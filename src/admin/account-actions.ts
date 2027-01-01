/**
 * @fileoverview The administrative writes on one account's status and role.
 *
 * Each write is a compare-and-set on the directory port, decided there together with the last-holder
 * check, and is followed by the steps that make it take effect: the status cache, the sessions or the
 * access tokens. The tenant and the actor are checked before any port call.
 *
 * @layer Admin
 */

import { Inject, Injectable, Optional } from '@nestjs/common'

import {
  AUTH_ERROR_CODES,
  AccountStatusService,
  AuthException,
  AuthService,
  BYMAX_AUTH_OPTIONS
} from '@bymax-one/nest-auth'
import type {
  AdminAuditActor,
  IUserDirectoryRepository,
  IUserRepository,
  ResolvedOptions
} from '@bymax-one/nest-auth'

import {
  auditedRun,
  blockedForDirectory,
  readSummary,
  readTargetRow,
  refusal,
  scopeOf
} from './account-action-support'
import type { AccountRef, ScopedAccount } from './account-action-support'
import { invalid, optionalInput, text } from './account-admin-input'
import type { UnlockedRow } from './account-admin-rows'
import type { AdminUserSummary } from './account-admin.types'
import { assertMayGrant, assertNotSelf, assertOutranks } from './actor-reach'
import type { AdminActorInput } from './admin-actor'
import { AdminAuditRunner } from './admin-audit-runner'
import {
  BYMAX_AUTH_ADMIN_DIRECTORY,
  BYMAX_AUTH_ADMIN_STATUSES,
  BYMAX_AUTH_ADMIN_USERS
} from './admin-options'
import type { AdminStatuses } from './admin-options'
import { BYMAX_AUTH_ADMIN_PROTECTED_ROLE } from './protected-role'

/** The longest reason an administrator may attach to a suspension. */
const MAX_REASON = 500
/** How many times a write that lost a race re-reads the account before it gives up. */
const WRITE_ATTEMPTS = 3

/** What the actions read of the authentication module's options. */
type ActionOptions = Pick<ResolvedOptions, 'roles' | 'blockedStatuses'>

export type { AccountRef }

/** The administrative writes on one account's status and role. */
@Injectable()
export class AccountActions {
  constructor(
    private readonly audit: AdminAuditRunner,
    private readonly auth: AuthService,
    private readonly accountStatus: AccountStatusService,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ActionOptions,
    @Inject(BYMAX_AUTH_ADMIN_USERS) private readonly users: IUserRepository,
    @Inject(BYMAX_AUTH_ADMIN_STATUSES) private readonly statuses: AdminStatuses,
    @Inject(BYMAX_AUTH_ADMIN_PROTECTED_ROLE) private readonly protectedRole: string,
    @Optional()
    @Inject(BYMAX_AUTH_ADMIN_DIRECTORY)
    private readonly directory?: IUserDirectoryRepository
  ) {}

  /**
   * Suspends an account: writes the suspended status, drops the cached status, then ends its sessions.
   * A failure after the write is reported and the write stands; repeating the call completes the rest.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who may not name itself.
   * @param input - An optional `reason` of at most 500 characters, forwarded to the audit hook only.
   * @returns The account as it stands afterwards.
   * @throws {@link AuthException} `auth.validation` for an input that is neither absent, `null` nor an object,
   *   or a `reason` that is not a string of at most 500 characters; `auth.last_admin` for the last active holder
   *   of the protected role.
   */
  async suspend(
    ref: AccountRef,
    actor: AdminActorInput,
    input?: { reason?: unknown }
  ): Promise<AdminUserSummary> {
    const reason = readReason(input)
    const { tenantId, userId, caller } = this.scope(ref, actor)
    assertNotSelf(actor, userId)
    const details = reason === undefined ? undefined : { reason }
    this.requireWrites()
    return await this.audited(
      'auth.user.suspended',
      caller,
      { tenantId, userId },
      details,
      async () => {
        const row = await this.readTarget(tenantId, userId)
        assertOutranks(actor, row.role, this.options.roles.hierarchy)
        await this.writeStatus(actor, row, this.statuses.suspended)
        await this.accountStatus.invalidate({ userId, tenantId })
        await this.auth.revokeAllSessions({ userId, tenantId })
        return await this.summary(tenantId, userId)
      }
    )
  }

  /**
   * Reactivates an account. A suspended account has every session ended first, after the reach check and on
   * each row a lost race re-reads; if that fails the account stays suspended and the call fails. Then it writes
   * the active status and drops the cached status. An active account revokes nothing. The sweep ends only the
   * sessions that exist when it runs. With `events.mode: 'required'` the sweep raises `auth.service_unavailable`
   * when the store refuses its `sessions_revoked` row, after the sessions ended and before the status is
   * written: the account stays suspended and repeating the call completes the reactivation.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller.
   * @returns The account as it stands afterwards.
   */
  async reactivate(ref: AccountRef, actor: AdminActorInput): Promise<AdminUserSummary> {
    const { tenantId, userId, caller } = this.scope(ref, actor)
    this.requireWrites()
    return await this.audited(
      'auth.user.reactivated',
      caller,
      { tenantId, userId },
      undefined,
      async () => {
        const row = await this.readTarget(tenantId, userId)
        assertOutranks(actor, row.role, this.options.roles.hierarchy)
        await this.writeStatus(actor, row, this.statuses.active, async () => {
          await this.auth.revokeAllSessions({ userId, tenantId })
        })
        await this.accountStatus.invalidate({ userId, tenantId })
        return await this.summary(tenantId, userId)
      }
    )
  }

  /**
   * Changes an account's role, then advances its token epoch so that access tokens carrying the old role
   * are refused at once. Refresh sessions stay, and the next refresh stamps the new role.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who may not name itself nor grant a role its own does not include.
   * @param input - The new `role`, a key of `roles.hierarchy`.
   * @returns The account as it stands afterwards.
   * @throws {@link AuthException} `auth.last_admin` for the last active holder of the protected role.
   */
  async changeRole(
    ref: AccountRef,
    actor: AdminActorInput,
    input: { role: unknown }
  ): Promise<AdminUserSummary> {
    const { tenantId, userId, caller } = this.scope(ref, actor)
    const role = this.readRole(input)
    assertNotSelf(actor, userId)
    assertMayGrant(actor, role, this.options.roles.hierarchy)
    this.requireWrites()
    return await this.audited(
      'auth.user.role_changed',
      caller,
      { tenantId, userId },
      { to: role },
      async () => {
        const row = await this.readTarget(tenantId, userId)
        assertOutranks(actor, row.role, this.options.roles.hierarchy)
        await this.writeRole(actor, row, role)
        await this.accountStatus.invalidateAccessTokens({ userId, tenantId })
        return await this.summary(tenantId, userId)
      }
    )
  }

  private scope(ref: AccountRef, actor: AdminActorInput): ScopedAccount {
    return scopeOf(ref, actor)
  }

  private readRole(input: { role: unknown }): string {
    const role = text(Reflect.get(Object(input), 'role'))
    if (!Object.hasOwn(this.options.roles.hierarchy, role)) throw invalid()
    return role
  }

  private audited<T>(
    action: string,
    actor: AdminAuditActor,
    target: AccountRef,
    details: Record<string, string> | undefined,
    run: () => Promise<T>
  ): Promise<T> {
    return auditedRun(this.audit, action, actor, target, details, run)
  }

  private requireWrites(): IUserDirectoryRepository {
    const directory = this.directory
    if (
      directory === undefined ||
      typeof directory.updateRole !== 'function' ||
      typeof directory.updateStatusGuarded !== 'function'
    ) {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    }
    return directory
  }

  private async readTarget(tenantId: string, userId: string): Promise<UnlockedRow> {
    return await readTargetRow(this.users, this.options.blockedStatuses, tenantId, userId)
  }

  /**
   * Writes `status` over the status and the role `first` was read with, re-reading when another write
   * got there first. Every row read must be active or suspended, so a ban or a pending approval
   * is never overwritten and a repeat completes, and hold a role the actor outranks.
   */
  private async writeStatus(
    actor: AdminActorInput,
    first: UnlockedRow,
    status: string,
    sweep?: () => Promise<void>
  ): Promise<void> {
    const directory = this.requireWrites()
    let row = first
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
      if (row.status !== this.statuses.active && row.status !== this.statuses.suspended) {
        throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
      }
      if (sweep !== undefined && row.status === this.statuses.suspended) await sweep()
      const answer = await directory.updateStatusGuarded?.({
        tenantId: row.tenantId,
        userId: row.id,
        expectedStatus: row.status,
        expectedRole: row.role,
        status,
        protectedRole: this.protectedRole,
        blockedStatuses: blockedForDirectory(
          this.options.blockedStatuses,
          this.statuses,
          row.status
        )
      })
      if (answer === 'ok') return
      if (answer !== 'status_changed') throw refusal(answer)
      row = await this.readTarget(row.tenantId, row.id)
      assertOutranks(actor, row.role, this.options.roles.hierarchy)
    }
    throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
  }

  /**
   * Writes `role` over the role and the status `first` was read with, re-reading when another write
   * got there first. Each re-read row is checked against the actor again, since the account may now
   * hold a role the actor does not outrank.
   */
  private async writeRole(actor: AdminActorInput, first: UnlockedRow, role: string): Promise<void> {
    const directory = this.requireWrites()
    let row = first
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
      const answer = await directory.updateRole?.({
        tenantId: row.tenantId,
        userId: row.id,
        expectedRole: row.role,
        expectedStatus: row.status,
        role,
        protectedRole: this.protectedRole,
        blockedStatuses: blockedForDirectory(
          this.options.blockedStatuses,
          this.statuses,
          row.status
        )
      })
      if (answer === 'ok') return
      if (answer !== 'role_changed') throw refusal(answer)
      row = await this.readTarget(row.tenantId, row.id)
      assertOutranks(actor, row.role, this.options.roles.hierarchy)
    }
    throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
  }

  private async summary(tenantId: string, userId: string): Promise<AdminUserSummary> {
    return await readSummary(this.users, this.auth, this.options.blockedStatuses, tenantId, userId)
  }
}

function readReason(input: { reason?: unknown } | undefined): string | undefined {
  const reason = Reflect.get(optionalInput(input) ?? {}, 'reason')
  if (reason === undefined) return undefined
  if (typeof reason !== 'string' || reason.length > MAX_REASON) throw invalid()
  return reason
}
