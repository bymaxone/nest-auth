/**
 * @fileoverview The two halves of an OAuth sign-in, once a provider profile is trusted.
 *
 * `resolveSignIn` decides who the flow is: the `onOAuthLogin` hook, the account created or linked,
 * the invitation vetted, the sign-in gates and the token epoch. Nothing that says "this person
 * signed in" happens there. `openSignIn` signs that person in: an account with a second factor
 * gets the MFA challenge and nothing else; any other account has the invitation completed, the
 * session issued, and the side effects of a login run.
 *
 * @layer Service
 */

import type { Logger } from '@nestjs/common'

import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type {
  HookContext,
  IAuthHooks,
  OAuthLoginContext,
  OAuthLoginResult
} from '../interfaces/auth-hooks.interface'
import type { AuthResult, OAuthMfaChallengeResult } from '../interfaces/auth-result.interface'
import type { OAuthProfile } from '../interfaces/oauth-provider.interface'
import type {
  AuthUser,
  IUserRepository,
  SafeAuthUser
} from '../interfaces/user-repository.interface'
import { logEvent } from '../observability/log-event'
import type { AuthEventsRecorder } from '../services/auth-events.recorder'
import type { SessionService } from '../services/session.service'
import { CREDENTIAL_PROVED, type TokenManagerService } from '../services/token-manager.service'
import { toAccountView, toSafeUser } from '../utils/mfa-safe-user'
import { readEpochThenLoad } from '../utils/read-epoch-then-load'
import { recordRegistered, recordSignedIn, type SignInVia } from '../utils/record-sign-in'
import { runDetached } from '../utils/run-detached'
import { sanitizeHeaders } from '../utils/sanitize-headers'
import { checked, pinned } from '../utils/settle'
import { assertMaySignIn, createAccount, linkAccount } from './oauth-account'
import type { HandoffRecord } from './oauth-handoff-record'
import {
  reopenInvitation,
  type InvitationAccepts,
  type PendingInvitation
} from './oauth-invitation'

/** What both halves read from the service that owns them. */
export interface SignInDeps {
  readonly hooks: IAuthHooks | null
  readonly userRepo: IUserRepository
  readonly tokenManager: Pick<
    TokenManagerService,
    'readEpoch' | 'issueTokens' | 'issueMfaTempToken'
  >
  readonly sessionService: Pick<SessionService, 'createSession'>
  readonly options: {
    readonly sessions: { readonly enabled: boolean }
    readonly registration: ResolvedOptions['registration']
    readonly blockedStatuses: readonly string[]
    readonly emailVerification: { readonly required: boolean }
  }
  /** The authentication event recorder, or absent when the deployment records nothing. */
  readonly events?: AuthEventsRecorder | null
  readonly logger: Logger
}

/** What a trusted profile arrives with: the provider, the tenant, the profile and the request facts. */
export interface SignInFlow {
  readonly provider: string
  readonly tenantId: string
  readonly profile: OAuthProfile
  /** The account already found for the identity, or `null`. */
  readonly existingAuthUser: AuthUser | null
  /** How the account was found, given to the hooks as `oauthLogin`. */
  readonly oauthLogin: OAuthLoginContext
  /** The route the profile came through, which names the sign-in event. */
  readonly via: SignInVia
  readonly ip: string
  readonly userAgent: string
  readonly headers: Record<string, string | string[] | undefined>
}

/** Who the flow is, and what opening its session needs. */
export interface ResolvedSignIn {
  readonly authUser: AuthUser
  /** The token epoch read before the account was. */
  readonly epoch: number
  /** Whether the flow created the account: the one fact of the hook's answer the sign-in reads again. */
  readonly created: boolean
  readonly hookContext: HookContext
  /** What completes the invitation once the session is open; only `complete` is read after the resolve. */
  readonly invitation: Pick<PendingInvitation, 'complete'> | null
  readonly via: SignInVia
}

/** The client a session is issued to. */
export interface SignInClient {
  readonly ip: string
  readonly userAgent: string
}

/**
 * What the hooks of a callback are told: the tenant and the address the flow resolved to, which
 * come from the server-side state record and the provider's profile, never from the callback
 * request. `onOAuthLogin` is the only place a deployment can enforce tenant membership.
 */
function callbackHookContext(
  tenantId: string,
  email: string,
  ip: string,
  userAgent: string,
  headers: Record<string, string | string[] | undefined>
): HookContext {
  const sanitizedHeaders = sanitizeHeaders(headers)
  return { plane: 'dashboard', tenantId, email, ip, userAgent, sanitizedHeaders }
}

/**
 * Decides who the flow is: `onOAuthLogin` chooses the strategy, the account is created, linked or
 * found, and the status and verification gates run. Opens no session and records no sign-in.
 *
 * @param deps - What the service owns.
 * @param flow - The provider, the tenant, the verified profile and the request facts.
 * @param invitation - The vetted invitation the flow carries, or `null`.
 * @returns The account, the epoch read before it, and what opening the session needs.
 * @throws `AuthException` when the hook is absent or rejects, or a gate refuses the account.
 */
export async function resolveSignIn(
  deps: SignInDeps,
  flow: SignInFlow,
  invitation: PendingInvitation | null
): Promise<ResolvedSignIn> {
  const { provider, tenantId, profile, existingAuthUser, ip, userAgent, headers } = flow
  const hookContext: HookContext = {
    ...callbackHookContext(tenantId, profile.email, ip, userAgent, headers),
    oauthLogin: flow.oauthLogin
  }
  const hookResult = await pinned(askHook(deps, profile, existingAuthUser, hookContext))
  const resolved = await pinned(
    resolveAccount(
      deps,
      { provider, tenantId, profile, hookResult, existingAuthUser, hookContext },
      invitation
    )
  )
  // Stored as soon as the account exists, before a gate can refuse it: a refused account is still registered.
  const register =
    hookResult.action === 'create'
      ? (): Promise<void> =>
          recordRegistered(deps.events ?? null, resolved, { via: flow.via, ip, userAgent })
      : undefined
  const { epoch, authUser } = await pinned(loadForSignIn(deps, resolved, register))
  return checked({
    authUser,
    epoch,
    created: hookResult.action === 'create',
    hookContext,
    invitation,
    via: flow.via
  })
}

/**
 * Rebuilds the resolved sign-in a central callback left for the originating host, from the record
 * that names it, and runs the checks that must hold now rather than at the callback.
 *
 * The account is read again, always: the callback could skip that for an account its own request
 * created, but time has passed. A token epoch that is no longer the record's means the sessions were
 * revoked since the callback, and the flow is refused here, before the invitation is completed, an
 * event is written or a second-factor challenge is issued. The epoch passed on is still the record's,
 * so a revocation that lands after this check is refused when the token is issued or first used. The
 * hook context is rebuilt from this request and the reloaded account's address.
 *
 * @param deps - What the service owns.
 * @param record - The consumed handoff record.
 * @param request - The handoff request's address, `User-Agent` and headers.
 * @param accepts - The invitation accept service, or `null` when workspaces are not enabled.
 * @returns What {@link openSignIn} signs in.
 * @throws `AuthException(OAUTH_FAILED)` when the account is gone, belongs to another tenant or its
 *   token epoch changed since the callback, what
 *   {@link assertMaySignIn} refuses, and `INVALID_INVITATION_TOKEN` when the record carries an
 *   invitation and workspaces are not enabled.
 */
export async function reopenSignIn(
  deps: SignInDeps,
  record: HandoffRecord,
  request: Pick<SignInFlow, 'ip' | 'userAgent' | 'headers'>,
  accepts: InvitationAccepts | null
): Promise<ResolvedSignIn> {
  const account = await pinned(
    deps.userRepo.findById({ id: record.userId, tenantId: record.tenantId })
  )
  const authUser = gateAccount(deps, account)
  if (authUser.tenantId !== record.tenantId) throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
  const current = await pinned(
    deps.tokenManager.readEpoch(record.userId, record.tenantId, 'dashboard')
  )
  if (current !== record.epoch) throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
  const { ip, userAgent, headers } = request
  return checked({
    authUser,
    epoch: record.epoch,
    created: record.created,
    hookContext: {
      ...callbackHookContext(record.tenantId, authUser.email, ip, userAgent, headers),
      oauthLogin: record.oauthLogin
    },
    invitation: record.invitation ? reopenInvitation(accepts, record.invitation) : null,
    via: 'oauth'
  })
}

/**
 * Signs a resolved flow in: the MFA challenge for an account with a second factor, otherwise the
 * invitation is completed, the session is opened, and only then is an account the invitation
 * created announced.
 *
 * @param deps - What the service owns.
 * @param resolved - What {@link resolveSignIn} answered.
 * @param client - The client address and its `User-Agent`.
 * @returns The auth result, or the MFA challenge.
 */
export async function openSignIn(
  deps: SignInDeps,
  resolved: ResolvedSignIn,
  client: SignInClient
): Promise<AuthResult | OAuthMfaChallengeResult> {
  if (resolved.authUser.mfaEnabled) {
    return checked(await pinned(issueMfaChallenge(deps, resolved.authUser, resolved.epoch)))
  }
  return checked(await pinned(completeAndOpen(deps, resolved, client)))
}

/**
 * Runs the `onOAuthLogin` hook, which decides the strategy; a missing hook refuses every sign-in.
 *
 * @throws `AuthException(OAUTH_FAILED)` when the hook is absent or answers nothing.
 */
async function askHook(
  deps: SignInDeps,
  profile: OAuthProfile,
  existingAuthUser: AuthUser | null,
  hookContext: HookContext
): Promise<OAuthLoginResult> {
  // Strip credential fields before passing to the hook.
  const existingUser: SafeAuthUser | null = existingAuthUser ? toSafeUser(existingAuthUser) : null
  const hookResult = await pinned(deps.hooks?.onOAuthLogin?.(profile, existingUser, hookContext))
  if (!hookResult) throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
  return checked(hookResult)
}

/**
 * Reads the epoch, then the account, and runs the sign-in gates.
 * `register` is given for an account the flow created, which is not read again.
 *
 * @throws `AuthException(OAUTH_FAILED)` when the account is gone, and what {@link assertMaySignIn}
 *   refuses: a blocked status, or an address that is not verified where verification is required.
 */
async function loadForSignIn(
  deps: SignInDeps,
  resolved: AuthUser,
  register: (() => Promise<void>) | undefined
): Promise<{ epoch: number; authUser: AuthUser }> {
  const { epoch, account } = await pinned(
    readEpochThenLoad(deps.tokenManager, deps.userRepo, resolved, register === undefined, register)
  )
  return checked({ epoch, authUser: gateAccount(deps, account) })
}

/** Refuses an account that is gone, or that the sign-in gates refuse; answers the account otherwise. */
function gateAccount(deps: SignInDeps, account: AuthUser | null): AuthUser {
  if (!account) throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
  assertMaySignIn(account, deps.options)
  return account
}

/**
 * Completes the invitation a flow carries, opens the session, and only then announces an account
 * the invitation created: a sign-in that fails to issue its session announces nothing, while the
 * membership stays written and the token spent.
 */
async function completeAndOpen(
  deps: SignInDeps,
  resolved: ResolvedSignIn,
  client: SignInClient
): Promise<AuthResult> {
  const { invitation, authUser, created, hookContext } = resolved
  const announce = await pinned(
    invitation?.complete(authUser, created, { ...hookContext, userId: authUser.id })
  )
  await pinned(recordSignedIn(deps.events ?? null, authUser, { ...client, via: resolved.via }))
  const session = await pinned(openSession(deps, resolved, client))
  announce?.()
  return checked(session)
}

/**
 * Issues the MFA temp token for an account that has a second factor.
 *
 * @returns The challenge the controller plants in a cookie or surfaces in the body.
 */
async function issueMfaChallenge(
  deps: SignInDeps,
  authUser: AuthUser,
  epoch: number
): Promise<OAuthMfaChallengeResult> {
  // The flow proved control of the provider account, not the second factor, and a session with
  // `mfaVerified: false` is refused on every request by `MfaRequiredGuard`. So issue the temp
  // token the password login issues, and let `/auth/mfa/challenge` produce the real session.
  // The challenge resolves the account tenant-scoped, so the tenant is bound here.
  const mfaTempToken = await pinned(
    deps.tokenManager.issueMfaTempToken(authUser.id, 'dashboard', epoch, authUser.tenantId)
  )
  logEvent(deps.logger, 'AUTH_LOGIN_MFA_CHALLENGED', {
    plane: 'dashboard',
    userId: authUser.id,
    tenantId: authUser.tenantId,
    via: 'oauth'
  })
  return checked({ mfaRequired: true, mfaTempToken })
}

/**
 * Issues the tokens and the tracked session of a completed sign-in, then runs the non-blocking
 * side effects of a login.
 */
async function openSession(
  deps: SignInDeps,
  resolved: ResolvedSignIn,
  client: SignInClient
): Promise<AuthResult> {
  const { authUser, epoch, hookContext } = resolved
  const { ip, userAgent } = client
  // Strip credentials before token issuance — prevents passwordHash / mfaSecret
  // from flowing into the AuthResult.user field that is serialized in the response.
  const safeUser = toSafeUser(authUser)
  const result = await pinned(
    deps.tokenManager.issueTokens(toAccountView(authUser), ip, userAgent, epoch, {
      ...CREDENTIAL_PROVED,
      refusedWith: AUTH_ERROR_CODES.OAUTH_FAILED
    })
  )

  // Create a tracked session if session management is enabled.
  if (deps.options.sessions.enabled) {
    await pinned(
      deps.sessionService.createSession({
        userId: safeUser.id,
        tenantId: safeUser.tenantId,
        rawRefreshToken: result.rawRefreshToken,
        ip,
        userAgent
      })
    )
  }

  logEvent(deps.logger, 'AUTH_LOGIN_SUCCEEDED', {
    plane: 'dashboard',
    userId: safeUser.id,
    tenantId: authUser.tenantId,
    via: 'oauth'
  })

  runLoginSideEffects(deps, safeUser, hookContext)
  return checked(result)
}

/** Starts the non-blocking side effects of a login; nothing waits for them. */
function runLoginSideEffects(
  deps: SignInDeps,
  safeUser: SafeAuthUser,
  hookContext: HookContext
): void {
  // The same non-blocking side effects a password login runs once it has succeeded. An MFA
  // account reaches them from the challenge completion instead, so this is only the path that
  // issued a session.
  runDetached(
    deps.logger,
    () => deps.userRepo.updateLastLogin({ id: safeUser.id, tenantId: safeUser.tenantId }),
    'updateLastLogin'
  )
  if (deps.hooks?.afterLogin) {
    const afterLogin = deps.hooks.afterLogin.bind(deps.hooks)
    runDetached(
      deps.logger,
      () => afterLogin(safeUser, { ...hookContext, userId: safeUser.id }),
      'afterLogin'
    )
  }
}

/**
 * Carries out the account strategy the `onOAuthLogin` hook chose.
 *
 * Under `registration: 'invitation-only'` a `create` is allowed only for a flow that carries a
 * vetted invitation; linking and signing in an existing account are not sign-ups.
 *
 * @throws `AuthException` for a rejected flow, a closed registration, a `link` with no account
 *   to link, or a create that collides with an existing address.
 */
async function resolveAccount(
  deps: SignInDeps,
  flow: {
    provider: string
    tenantId: string
    profile: OAuthProfile
    hookResult: OAuthLoginResult
    existingAuthUser: AuthUser | null
    hookContext: HookContext
  },
  invitation: PendingInvitation | null
): Promise<AuthUser> {
  const { provider, tenantId, profile, hookResult, existingAuthUser } = flow
  const accounts = { userRepo: deps.userRepo, logger: deps.logger }
  switch (hookResult.action) {
    case 'create':
      // A profile without an address (an Apple token after the app's first sign-in) has nothing to create from.
      if (profile.email.length === 0) throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
      if (invitation === null && deps.options.registration === 'invitation-only') {
        throw new AuthException(AUTH_ERROR_CODES.REGISTRATION_CLOSED)
      }
      return checked(
        await pinned(
          createAccount(accounts, provider, tenantId, profile, async (account) => {
            await pinned(invitation?.judgeNewAccount(account, flow.hookContext))
          })
        )
      )
    case 'link':
      return checked(
        await pinned(
          linkAccount(accounts, provider, profile, existingAuthUser, deps.options.blockedStatuses)
        )
      )
    case 'reject':
    default:
      throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
  }
}
