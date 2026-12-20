/**
 * @fileoverview The administrative actions that end an account's lockout or its sessions.
 *
 * Each action reads the account, checks the actor outranks it, then calls the authentication service
 * that already owns the effect, between the audit events of the runner.
 *
 * @layer Admin
 */

import { Inject, Injectable } from '@nestjs/common'

import { AuthService, BYMAX_AUTH_OPTIONS, SessionService } from '@bymax-one/nest-auth'
import type { IUserRepository, ResolvedOptions } from '@bymax-one/nest-auth'

import { auditedRun, readSummary, readTargetRow, scopeOf } from './account-action-support'
import type { AccountRef } from './account-action-support'
import { invalid } from './account-admin-input'
import type { UnlockedRow } from './account-admin-rows'
import type { AdminUserSummary } from './account-admin.types'
import { assertOutranks } from './actor-reach'
import type { AdminActorInput } from './admin-actor'
import { AdminAuditRunner } from './admin-audit-runner'
import { BYMAX_AUTH_ADMIN_USERS } from './admin-options'

/** What these actions read of the authentication module's options. */
type SessionActionOptions = Pick<ResolvedOptions, 'roles' | 'blockedStatuses'>

/** A session hash: the lowercase hex SHA-256 of a refresh token. */
const SESSION_HASH = /^[0-9a-f]{64}$/

/** The administrative actions that clear a lockout or end sessions. */
@Injectable()
export class AccountSessionActions {
  constructor(
    private readonly audit: AdminAuditRunner,
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: SessionActionOptions,
    @Inject(BYMAX_AUTH_ADMIN_USERS) private readonly users: IUserRepository
  ) {}

  /**
   * Clears an account's brute-force lockout. Clearing an account that is not locked changes nothing.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who must outrank the account's role.
   * @returns The account as it stands afterwards.
   */
  async unlock(ref: AccountRef, actor: AdminActorInput): Promise<AdminUserSummary> {
    const { tenantId, userId, caller } = scopeOf(ref, actor)
    return await auditedRun(
      this.audit,
      'auth.user.unlocked',
      caller,
      { tenantId, userId },
      undefined,
      async () => {
        const row = await this.target(actor, tenantId, userId)
        await this.auth.unlockAccount(row.email, tenantId)
        return await this.summary(tenantId, userId)
      }
    )
  }

  /**
   * Ends every session of an account and every access token it holds.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who must outrank the account's role.
   * @returns The account as it stands afterwards.
   */
  async revokeAll(ref: AccountRef, actor: AdminActorInput): Promise<AdminUserSummary> {
    const { tenantId, userId, caller } = scopeOf(ref, actor)
    return await auditedRun(
      this.audit,
      'auth.user.sessions_revoked',
      caller,
      { tenantId, userId },
      undefined,
      async () => {
        await this.target(actor, tenantId, userId)
        await this.auth.revokeAllSessions({ userId, tenantId })
        return await this.summary(tenantId, userId)
      }
    )
  }

  /**
   * Ends one session of an account, as the account's own `DELETE /sessions/:id` does: a session whose
   * record names no family also ends every access token of the account.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who must outrank the account's role.
   * @param input - The `sessionHash` of the session, as a session listing reports it.
   * @returns The account as it stands afterwards.
   * @throws {@link AuthException} `auth.session_not_found` when the account owns no such session.
   */
  async revokeOne(
    ref: AccountRef,
    actor: AdminActorInput,
    input: { sessionHash: unknown }
  ): Promise<AdminUserSummary> {
    const hash: unknown = Reflect.get(Object(input), 'sessionHash')
    if (typeof hash !== 'string' || !SESSION_HASH.test(hash)) throw invalid()
    const { tenantId, userId, caller } = scopeOf(ref, actor)
    return await auditedRun(
      this.audit,
      'auth.user.session_revoked',
      caller,
      { tenantId, userId },
      undefined,
      async () => {
        await this.target(actor, tenantId, userId)
        await this.sessions.revokeOtherSession({ userId, tenantId, sessionHash: hash })
        return await this.summary(tenantId, userId)
      }
    )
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
