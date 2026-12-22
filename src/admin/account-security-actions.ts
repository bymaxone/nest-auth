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
import type { UnlockedRow } from './account-admin-rows'
import type { AdminUserSummary } from './account-admin.types'
import { assertNotSelf, assertOutranks } from './actor-reach'
import type { AdminActorInput } from './admin-actor'
import { AdminAuditRunner } from './admin-audit-runner'
import { BYMAX_AUTH_ADMIN_DIRECTORY, BYMAX_AUTH_ADMIN_USERS } from './admin-options'

/** What these actions read of the authentication module's options. */
type SecurityActionOptions = Pick<
  ResolvedOptions,
  'roles' | 'blockedStatuses' | 'emailVerification' | 'tenantIdResolver'
>

/** The request `resendVerificationEmail` takes; with no tenant resolver configured it reads nothing from it. */
const NO_REQUEST: Parameters<AuthService['resendVerificationEmail']>[2] = Object.create(null)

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
   * Marks an account's address unverified, then ends its access tokens so that the next sign-in or
   * refresh asks for the address to be verified again.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who must outrank the account's role and may not name itself.
   * @returns The account as it stands afterwards.
   * @throws {@link AuthException} `auth.feature_not_configured` when `emailVerification.required` is off.
   */
  async requireReverification(ref: AccountRef, actor: AdminActorInput): Promise<AdminUserSummary> {
    const { tenantId, userId, caller } = scopeOf(ref, actor)
    assertNotSelf(actor, userId)
    if (!this.options.emailVerification.required) {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    }
    return await auditedRun(
      this.audit,
      'auth.user.email_reverification_required',
      caller,
      { tenantId, userId },
      undefined,
      async () => {
        await this.markUnverified(actor, tenantId, userId)
        await this.accountStatus.invalidateAccessTokens({ userId, tenantId })
        return await this.summary(tenantId, userId)
      }
    )
  }

  /**
   * Sends the account a verification code again, under the same cooldown as the account's own request.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who must outrank the account's role.
   * @returns The account as it stands afterwards.
   * @throws {@link AuthException} `auth.account_state_conflict` when the address is already verified,
   *   `auth.feature_not_configured` when a `tenantIdResolver` decides the tenant from a request.
   */
  async resendVerification(ref: AccountRef, actor: AdminActorInput): Promise<AdminUserSummary> {
    const { tenantId, userId, caller } = scopeOf(ref, actor)
    if (this.options.tenantIdResolver !== undefined) {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    }
    return await auditedRun(
      this.audit,
      'auth.user.verification_resent',
      caller,
      { tenantId, userId },
      undefined,
      async () => {
        const row = await this.target(actor, tenantId, userId)
        if (row.emailVerified) throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
        await this.auth.resendVerificationEmail(tenantId, row.email, NO_REQUEST)
        return await this.summary(tenantId, userId)
      }
    )
  }

  /**
   * Writes the unverified flag over the flag the actor read, reading again when a verification got there
   * first. A directory without `updateEmailVerifiedGuarded` keeps the unguarded write, last write wins.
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
        emailVerified: false
      })
      if (answer === 'ok') return
      if (answer === 'not_found') throw new AuthException(AUTH_ERROR_CODES.USER_NOT_FOUND)
      if (answer !== 'email_verified_changed') throw new AuthException(AUTH_ERROR_CODES.INTERNAL)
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
