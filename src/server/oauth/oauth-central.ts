/**
 * @fileoverview The two halves of the central callback that are not the provider exchange: the record
 * the callback leaves for the originating host, and the redemption of it there.
 *
 * @layer OAuth
 */

import type { LoggerService } from '@nestjs/common'
import type { Request } from 'express'

import type { ResolvedCentralCallback } from '../config/oauth-central-callback-options'
import type { ResolvedOptions } from '../config/resolved-options'
import { timingSafeCompare, sha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { AuthResult, OAuthMfaChallengeResult } from '../interfaces/auth-result.interface'
import { logEvent } from '../observability/log-event'
import type { AuthRedisService } from '../redis/auth-redis.service'
import type { TenantGateService } from '../services/tenant-gate.service'
import type { WorkspaceInvitationAcceptService } from '../services/workspace-invitation-accept.service'
import { assertTenantUsable } from '../utils/assert-tenant-usable'
import { resolveTenantId, type TenantObserver } from '../utils/resolve-tenant-id'
import { checked, pinned } from '../utils/settle'
import type { HandoffRecord } from './oauth-handoff-record'
import { redeemHandoff } from './oauth-handoff-store'
import type { PendingInvitation } from './oauth-invitation'
import { originOfRequest } from './oauth-origin'
import { openSignIn, reopenSignIn, type ResolvedSignIn, type SignInDeps } from './oauth-sign-in'

/** The codes a sign-in gate or the invitation can raise to say "this account may not sign in". */
const ACCOUNT_REFUSALS: ReadonlySet<string> = new Set([
  AUTH_ERROR_CODES.ACCOUNT_BANNED,
  AUTH_ERROR_CODES.ACCOUNT_SUSPENDED,
  AUTH_ERROR_CODES.ACCOUNT_INACTIVE,
  AUTH_ERROR_CODES.ACCOUNT_PENDING_DELETION,
  AUTH_ERROR_CODES.PENDING_APPROVAL,
  AUTH_ERROR_CODES.EMAIL_NOT_VERIFIED,
  AUTH_ERROR_CODES.INVALID_INVITATION_TOKEN,
  AUTH_ERROR_CODES.INVITATION_EMAIL_MISMATCH,
  AUTH_ERROR_CODES.WORKSPACE_LIMIT_REACHED,
  AUTH_ERROR_CODES.FORBIDDEN
])

/** The code of an `AuthException`, or `null` for anything else. */
function codeOf(error: unknown): string | null {
  if (!(error instanceof AuthException)) return null
  const code = (error.getResponse() as { error?: { code?: unknown } }).error?.code
  return typeof code === 'string' ? code : null
}

/**
 * Whether an error is the answer of an account gate or of the invitation: the ones the handoff turns into
 * `auth.oauth_failed`, so a stranger holding a code learns nothing about the account. Everything else, a store
 * outage included, is not a refusal of the account and passes through as it is.
 */
export function isAccountRefusal(error: unknown): boolean {
  const code = codeOf(error)
  return code !== null && ACCOUNT_REFUSALS.has(code)
}

/** The record the callback leaves for the originating host. It names the account and holds no credential. */
export function handoffRecord(
  resolved: ResolvedSignIn,
  flow: {
    readonly provider: string
    readonly originHost: string
    readonly state: string
    readonly oauthLogin: HandoffRecord['oauthLogin']
  },
  invitation: PendingInvitation | null
): HandoffRecord {
  return {
    v: 1,
    userId: resolved.authUser.id,
    tenantId: resolved.authUser.tenantId,
    provider: flow.provider,
    originHost: flow.originHost,
    stateHash: sha256(flow.state),
    epoch: resolved.epoch,
    created: resolved.created,
    oauthLogin: flow.oauthLogin,
    ...(invitation === null ? {} : { invitation: invitation.state() })
  }
}

/** Where the browser goes to redeem a code: the origin it started on, at the resolved handoff path. */
export function handoffLocation(origin: string, handoffPath: string, code: string): string {
  return `${origin}${handoffPath}?code=${code}`
}

/** What the redemption reads. */
export interface RedeemDeps {
  readonly sign: SignInDeps
  readonly options: ResolvedOptions
  readonly invitations: WorkspaceInvitationAcceptService | null
  readonly redis: Pick<AuthRedisService, 'getdel' | 'setIfAbsent'>
  readonly logger: Pick<LoggerService, 'log' | 'warn' | 'error'>
  /** What tells whether the tenant of a redeemed handoff may sign in and which hosts are tenants'; `null` when no gate is wired. */
  readonly tenantGate: (TenantObserver & Pick<TenantGateService, 'isHostAllowed'>) | null
}

function refuse(deps: RedeemDeps, reason: string): never {
  logEvent(deps.logger, 'AUTH_OAUTH_HANDOFF_REFUSED', { reason })
  throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
}

/** Checks that the browser redeeming the code is the one the flow started in, on the host it started on. */
async function assertSameBrowser(
  deps: RedeemDeps,
  central: ResolvedCentralCallback,
  record: HandoffRecord,
  req: Request,
  stateCookie: string | undefined
): Promise<void> {
  const rules = {
    central,
    secureCookies: deps.options.secureCookies,
    logger: deps.logger,
    tenantGate: deps.tenantGate
  }
  const origin = await pinned(originOfRequest(req, rules))
  if (origin !== record.originHost) refuse(deps, 'host_mismatch')
  if (stateCookie === undefined || !timingSafeCompare(sha256(stateCookie), record.stateHash)) {
    refuse(deps, 'cookie_mismatch')
  }
  const resolver = deps.options.tenantIdResolver
  if (resolver !== undefined) {
    // The resolved tenant is only compared with the one the handoff recorded, so no registry lookup is made here.
    const tenantId = await pinned(resolveTenantId(undefined, req, resolver, null))
    if (tenantId !== record.tenantId) refuse(deps, 'tenant_mismatch')
  }
}

/**
 * Redeems a handoff code and signs the account in.
 *
 * The record is spent first, so a code that fails any later check is gone. A refusal of the account (a blocked
 * status, an unverified address, an invitation that no longer holds, an account that is gone, one of another
 * tenant, or a token epoch that moved since the callback) answers `auth.oauth_failed` and is logged once as
 * `account_refused`; any other failure, a store outage included, passes through unchanged.
 *
 * @throws `AuthException(OAUTH_FAILED)` for a refused code, host, browser, tenant or account.
 */
export async function redeemHandoffSignIn(
  deps: RedeemDeps,
  code: string,
  req: Request,
  stateCookie: string | undefined,
  client: { ip: string; userAgent: string }
): Promise<AuthResult | OAuthMfaChallengeResult> {
  const central = deps.options.oauth?.centralCallback
  if (central?.enabled !== true) refuse(deps, 'not_enabled')
  const record = await pinned(redeemHandoff({ redis: deps.redis, logger: deps.logger }, code))
  await pinned(assertSameBrowser(deps, central, record, req, stateCookie))
  // The code is spent and the three proofs hold, so the tenant the flow began for is the one asked about.
  await pinned(assertTenantUsable(deps.options, deps.tenantGate, record.tenantId))
  try {
    const resolved = await pinned(
      reopenSignIn(
        deps.sign,
        record,
        { ...client, headers: req.headers as Record<string, string | string[] | undefined> },
        deps.invitations
      )
    )
    return checked(await pinned(openSignIn(deps.sign, resolved, client)))
  } catch (error) {
    // A gone account, another tenant and a revoked epoch already answer `oauth_failed`, so they are
    // not in the account codes; they are the same refusal and are logged as one.
    if (isAccountRefusal(error) || codeOf(error) === AUTH_ERROR_CODES.OAUTH_FAILED) {
      refuse(deps, 'account_refused')
    }
    throw error
  }
}
