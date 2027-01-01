/**
 * @fileoverview The administrative actions on an account's second factor and its verified address.
 *
 * Each action reads the account, checks the actor outranks it, then calls the service or the port that
 * owns the effect, between the audit events of the runner. A deployment that has not configured the
 * feature an action needs refuses it before anything is read.
 *
 * @layer Admin
 */

import { Inject, Injectable, Optional } from '@nestjs/common'

import {
  AUTH_ERROR_CODES,
  AccountStatusService,
  AuthException,
  AuthService,
  BYMAX_AUTH_OPTIONS,
  MfaService
} from '@bymax-one/nest-auth'
import type {
  IUserDirectoryRepository,
  IUserRepository,
  ResolvedOptions
} from '@bymax-one/nest-auth'

import { auditedRun, readSummary, readTargetRow, scopeOf } from './account-action-support'
import type { AccountRef } from './account-action-support'
import { invalid, optionalInput } from './account-admin-input'
import type { UnlockedRow } from './account-admin-rows'
import type {
  AdminUserSummary,
  RequireReverificationOptions,
  ReverificationResult
} from './account-admin.types'
import { assertNotSelf, assertOutranks } from './actor-reach'
import type { AdminActorInput } from './admin-actor'
import { AdminAuditRunner } from './admin-audit-runner'
import { BYMAX_AUTH_ADMIN_DIRECTORY, BYMAX_AUTH_ADMIN_USERS } from './admin-options'
import { BYMAX_AUTH_VERIFICATION_SEND, type VerificationSend } from './verification-send'

/** What these actions read of the authentication module's options. */
type SecurityActionOptions = Pick<
  ResolvedOptions,
  'roles' | 'blockedStatuses' | 'emailVerification'
>

/** How many times a write that loses to a concurrent one is repeated before the action gives up. */
const WRITE_ATTEMPTS = 3

/** The administrative actions on a second factor and a verified address. */
@Injectable()
export class AccountSecurityActions {
  constructor(
    private readonly audit: AdminAuditRunner,
    private readonly auth: AuthService,
    private readonly accountStatus: AccountStatusService,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: SecurityActionOptions,
    @Inject(BYMAX_AUTH_ADMIN_USERS) private readonly users: IUserRepository,
    @Inject(BYMAX_AUTH_VERIFICATION_SEND) private readonly verificationSend: VerificationSend,
    @Optional() private readonly mfa?: MfaService,
    @Optional()
    @Inject(BYMAX_AUTH_ADMIN_DIRECTORY)
    private readonly directory?: IUserDirectoryRepository
  ) {}

  /**
   * Removes an account's second factor. The reset ends every session of the account and every access
   * token it holds, so nothing opened with the old factor outlives it.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who must outrank the account's role and may not name itself.
   * @returns The account as it stands afterwards.
   * @throws {@link AuthException} `auth.feature_not_configured` when MFA is not configured.
   */
  async resetMfa(ref: AccountRef, actor: AdminActorInput): Promise<AdminUserSummary> {
    const { tenantId, userId, caller } = scopeOf(ref, actor)
    assertNotSelf(actor, userId)
    const mfa = this.mfa
    if (mfa === undefined) throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    return await auditedRun(
      this.audit,
      'auth.user.mfa_reset',
      caller,
      { tenantId, userId },
      undefined,
      async () => {
        await this.target(actor, tenantId, userId)
        await mfa.resetMfa(userId, 'dashboard', tenantId)
        return await this.summary(tenantId, userId)
      }
    )
  }

  /**
   * Marks an account's address unverified and, when verification is required, ends its access tokens so
   * that the next sign-in or refresh asks for the address to be verified again.
   *
   * The steps run in this order: the flag is written, the access tokens are ended (only when
   * `emailVerification.required` is on), the cached account status is dropped, then the code is sent (only
   * with `send`). The tokens go first so that a failing cache drop cannot leave them live. A step that fails fails the call and the audit event is `failed`, with the earlier steps
   * already done; repeating the call is safe, it writes the same flag, drops the same cache, ends the
   * tokens again and takes the resend cooldown.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who must outrank the account's role and may not name itself.
   * @param options - `send` hands the account a verification code after the steps above.
   * @returns The account as it stands afterwards. `accessChanged` is true when the access tokens were
   *   ended, which is when `emailVerification.required` is on. `sent` is present only with `send` and is
   *   true only when the code was stored and its send started, not that the provider took it.
   * @throws {@link AuthException} `auth.validation` for options that are not an object or a `send` that is not
   *   a boolean, before anything is written.
   */
  async requireReverification(
    ref: AccountRef,
    actor: AdminActorInput,
    options: RequireReverificationOptions = {}
  ): Promise<ReverificationResult> {
    const { tenantId, userId, caller } = scopeOf(ref, actor)
    assertNotSelf(actor, userId)
    const send = readSend(options)
    const accessChanged = this.options.emailVerification.required
    return await auditedRun(
      this.audit,
      'auth.user.email_reverification_required',
      caller,
      { tenantId, userId },
      undefined,
      async () => {
        await this.markUnverified(actor, tenantId, userId)
        if (accessChanged) await this.accountStatus.invalidateAccessTokens({ userId, tenantId })
        await this.accountStatus.invalidate({ userId, tenantId })
        const summary = await this.summary(tenantId, userId)
        if (!send) return { ...summary, accessChanged }
        const sent = await this.verificationSend.resend({ tenantId, email: summary.email })
        return { ...summary, accessChanged, sent }
      }
    )
  }

  /**
   * Sends the account a verification code again, under the same cooldown as the account's own request.
   * The tenant is the one of `ref`; a configured `tenantIdResolver` is not asked.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who must outrank the account's role.
   * @returns The account as it stands afterwards, and `sent`: true only when the code was stored and its send started, not that the provider took it. A cooldown already taken, no provider and an account verified in the meantime
   *   answer `sent: false`; no provider and a code that could not be stored still hold the cooldown, so a
   *   repeat inside it also answers `sent: false`.
   * @throws {@link AuthException} `auth.account_state_conflict` when the address is already verified.
   */
  async resendVerification(
    ref: AccountRef,
    actor: AdminActorInput
  ): Promise<AdminUserSummary & { sent: boolean }> {
    const { tenantId, userId, caller } = scopeOf(ref, actor)
    return await auditedRun(
      this.audit,
      'auth.user.verification_resent',
      caller,
      { tenantId, userId },
      undefined,
      async () => {
        const row = await this.target(actor, tenantId, userId)
        if (row.emailVerified) throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
        const sent = await this.verificationSend.resend({ tenantId, email: row.email })
        return { ...(await this.summary(tenantId, userId)), sent }
      }
    )
  }

  /**
   * Writes the unverified flag over the flag and the role the actor read, reading again when a
   * verification or a role change got there first. A directory without `updateEmailVerifiedGuarded` keeps
   * the unguarded write, last write wins on both.
   */
  private async markUnverified(
    actor: AdminActorInput,
    tenantId: string,
    userId: string
  ): Promise<void> {
    const guarded = this.directory?.updateEmailVerifiedGuarded?.bind(this.directory)
    if (guarded === undefined) {
      await this.target(actor, tenantId, userId)
      await this.users.updateEmailVerified({ id: userId, tenantId, verified: false })
      return
    }
    let row = await this.target(actor, tenantId, userId)
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
      const answer = await guarded({
        tenantId,
        userId,
        expectedEmailVerified: row.emailVerified,
        expectedRole: row.role,
        emailVerified: false
      })
      if (answer === 'ok') return
      if (answer === 'not_found') throw new AuthException(AUTH_ERROR_CODES.USER_NOT_FOUND)
      if (answer !== 'email_verified_changed' && answer !== 'role_changed') {
        throw new AuthException(AUTH_ERROR_CODES.INTERNAL)
      }
      row = await this.target(actor, tenantId, userId)
    }
    throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
  }

  private async target(
    actor: AdminActorInput,
    tenantId: string,
    userId: string
  ): Promise<UnlockedRow> {
    const row = await readTargetRow(this.users, this.options.blockedStatuses, tenantId, userId)
    assertOutranks(actor, row.role, this.options.roles.hierarchy)
    return row
  }

  private summary(tenantId: string, userId: string): Promise<AdminUserSummary> {
    return readSummary(this.users, this.auth, this.options.blockedStatuses, tenantId, userId)
  }
}

/**
 * Reads `send` of the options once: absent, `null` options and `false` send nothing, `true` sends.
 *
 * @throws {@link AuthException} `auth.validation` for options that are not an object, or a `send` that is
 *   neither a boolean nor absent.
 */
function readSend(options: unknown): boolean {
  const source = optionalInput(options)
  if (source === undefined) return false
  const send: unknown = Reflect.get(source, 'send')
  if (send === undefined || typeof send === 'boolean') return send === true
  throw invalid()
}
