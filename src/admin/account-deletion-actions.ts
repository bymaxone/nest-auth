/**
 * @fileoverview The administrative removal of one account: the steps the account's own deletion runs,
 * in the same order, for a caller who is not the account.
 *
 * The memberships go first, then the sessions, then the library's own records, then the row, which the
 * directory removes only while another holder of the protected role remains. A failure before the row is
 * removed leaves the account in place and repeating the call completes the rest, because every step
 * before the removal can run again without harm. The account is read and authorized again after the host's
 * hook and whenever the directory reports that its role changed, so a promotion is never removed by a
 * caller who no longer outranks it. The account is told nothing: no address is mailed.
 *
 * @layer Admin
 */

import { Inject, Injectable, Logger, Optional } from '@nestjs/common'

import {
  AUTH_ERROR_CODES,
  AccountStatusService,
  AuthException,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  MembershipService,
  MfaService,
  hmacSha256
} from '@bymax-one/nest-auth'
import type {
  AdminAuditActor,
  HookContext,
  IAuthHooks,
  IUserDirectoryRepository,
  IUserRepository,
  ResolvedOptions,
  SafeAuthUser
} from '@bymax-one/nest-auth'

import { auditedRun, blockedForDirectory, refusal, scopeOf } from './account-action-support'
import type { AccountRef } from './account-action-support'
import { readPage, readRow } from './account-admin-rows'
import type { UnlockedRow } from './account-admin-rows'
import { BYMAX_AUTH_ACCOUNT_REMOVAL, type AccountRemoval } from './account-removal'
import { assertNotSelf, assertOutranks } from './actor-reach'
import type { AdminActorInput } from './admin-actor'
import { AdminAuditRunner } from './admin-audit-runner'
import {
  BYMAX_AUTH_ADMIN_DIRECTORY,
  BYMAX_AUTH_ADMIN_STATUSES,
  BYMAX_AUTH_ADMIN_USERS
} from './admin-options'
import type { AdminStatuses } from './admin-options'
import { attemptInOrder, type DeferredStep } from './attempt-in-order'
import { BYMAX_AUTH_PENDING_CODE_DROP, type PendingCodeDrop } from './pending-code-drop'
import { BYMAX_AUTH_ADMIN_PROTECTED_ROLE } from './protected-role'

/** How many times a removal is tried against a role that keeps changing. */
const WRITE_ATTEMPTS = 3

/** How many holders of the protected role the last-holder check reads at once. */
const HOLDER_PAGE = 100

/** What these actions read of the authentication module's options. */
type DeletionOptions = Pick<ResolvedOptions, 'roles' | 'blockedStatuses' | 'hmacKey'>

/** What the directory's guarded removal answers; absent only for a directory without one. */
type DeleteAnswer =
  Awaited<ReturnType<NonNullable<IUserDirectoryRepository['deleteGuarded']>>> | undefined

/** An account as the repository answered it, before the credentials are removed. */
type Account = Awaited<ReturnType<IUserRepository['findById']>>

/**
 * The subject a one-time code of an address is stored under: the tenant, length-prefixed, then the
 * normalized address. It must equal the subject the library's own flows derive.
 */
function otpSubject(tenantId: string, email: string): string {
  return `${Buffer.byteLength(tenantId, 'utf8')}:${tenantId}:${email.trim().toLowerCase()}`
}

/** The administrative removal of one account. */
@Injectable()
export class AccountDeletionActions {
  private readonly logger = new Logger(AccountDeletionActions.name)

  constructor(
    private readonly audit: AdminAuditRunner,
    @Inject(BYMAX_AUTH_ACCOUNT_REMOVAL) private readonly removal: AccountRemoval,
    private readonly accountStatus: AccountStatusService,
    @Inject(BYMAX_AUTH_PENDING_CODE_DROP) private readonly dropCode: PendingCodeDrop,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: DeletionOptions,
    @Inject(BYMAX_AUTH_ADMIN_USERS) private readonly users: IUserRepository,
    @Inject(BYMAX_AUTH_ADMIN_PROTECTED_ROLE) private readonly protectedRole: string,
    @Inject(BYMAX_AUTH_ADMIN_STATUSES) private readonly statuses: AdminStatuses,
    @Optional() @Inject(BYMAX_AUTH_HOOKS) private readonly hooks?: IAuthHooks | null,
    @Optional() private readonly memberships?: MembershipService,
    @Optional() private readonly mfa?: MfaService,
    @Optional()
    @Inject(BYMAX_AUTH_ADMIN_DIRECTORY)
    private readonly directory?: IUserDirectoryRepository
  ) {}

  /**
   * Removes an account, audited as `auth.user.deleted`.
   *
   * Nothing is written before the refusals that need no write: the tenant and the actor, the account
   * itself, the actor's rank over its role, and the last holder of the protected role. Then the host's
   * `beforeAccountDeletion` may refuse. The account is then read and authorized again, the last-holder
   * check is repeated on that row, the memberships
   * are removed (a workspace's only owner refuses with `auth.last_owner`), every session and access
   * token ends, the library's records of the account are dropped, and the directory removes the row
   * unless its role changed meanwhile or it is the last active holder of the protected role.
   * The sessions end under the reason `account_deleted`, and `AUTH_ACCOUNT_DELETED` is logged once the row
   * is gone, whether or not the host has an `afterAccountDeletion`. A directory that throws from
   * `deleteGuarded` may have committed: the account is read again and one the store no longer has counts as
   * removed, so `afterAccountDeletion` is at-least-once when another removal of it ran at that moment and
   * the host's handler must be idempotent.
   * `afterAccountDeletion` is told without being awaited. A refusal that comes after the memberships are
   * removed (`auth.last_admin` from the directory, `auth.insufficient_role` or
   * `auth.account_state_conflict` after a role change) leaves the account in place but without its
   * sessions, memberships, one-time codes, pending MFA enrolment and pending invitation; repeating the
   * call does not undo that. Known limit: the last-holder check is a count, so two callers removing the
   * last two holders at once both pass it, and a role changed to the protected role meanwhile is caught
   * only by `deleteGuarded`. The row is not reserved: rolling a reservation back could reactivate an
   * account another administrator suspended.
   * The sessions end again once the row is gone, so `onSessionsRevoked` runs twice and must accept a
   * repeat. With `events.mode: 'required'` the `sessions_revoked` row of each sweep is stored after the
   * removal, once `account_deleted` is: a refused row of the first sweep does not stop the removal, and
   * when the account is gone the first refused row is raised as `auth.service_unavailable` after the
   * audit closed `succeeded`; a failure of a later step is the error raised, the first sweep's row is
   * still attempted and no `account_deleted` row is stored. A sign-in that read the row earlier and
   * issues its session after that pass is refused at its refresh and at the first status check that
   * reads the account (`userStatusCacheTtlSeconds` at most).
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who may not name itself nor an account whose role includes its own and
   *   differs from it; a peer of the same role, or an unrelated role, may be removed.
   * @throws {@link AuthException} `auth.feature_not_configured` when the directory has no
   *   `deleteGuarded`, `auth.user_not_found`, `auth.last_admin`, `auth.last_owner` with
   *   `details.workspaces`, `auth.forbidden` when `beforeAccountDeletion` refuses,
   *   `auth.insufficient_role` when the account now holds a role the caller does not outrank, and
   *   `auth.account_state_conflict` when its role keeps changing.
   */
  async deleteUser(ref: AccountRef, actor: AdminActorInput): Promise<void> {
    const { tenantId, userId, caller } = scopeOf(ref, actor)
    assertNotSelf(actor, userId)
    const directory = this.requireDeletes()
    const refused = await auditedRun(
      this.audit,
      'auth.user.deleted',
      caller,
      { tenantId, userId },
      undefined,
      async () => {
        const account = await this.readAccount(tenantId, userId)
        const first = readRow(account, tenantId, this.options.blockedStatuses)
        assertOutranks(actor, first.role, this.options.roles.hierarchy)
        await this.assertNotOnlyHolder(directory, first)
        const context = hookContext(first, caller)
        await this.assertAllowed(account as NonNullable<Account>, context)
        const row = await this.reauthorize(actor, tenantId, userId)
        await this.assertNotOnlyHolder(directory, row)
        const rows: DeferredStep[] = []
        try {
          await this.memberships?.removeAllForUser(tenantId, userId, caller.id, context)
          rows.push(await this.removal.revokeSessions({ userId, tenantId }))
          await this.dropLibraryRecords(row)
          await this.removeRow(actor, directory, row)
          const again = await this.revokeAfterRemoval(tenantId, userId)
          if (again !== undefined) rows.push(again)
          await this.dropCachedStatus(tenantId, userId)
        } catch (error: unknown) {
          await this.storeRowsAfterFailure(rows)
          throw error
        }
        return this.announce(row, context, rows)
      }
    )
    if (refused !== undefined) throw refused.error
  }

  private requireDeletes(): IUserDirectoryRepository {
    const directory = this.directory
    if (directory === undefined || typeof directory.deleteGuarded !== 'function') {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    }
    return directory
  }

  /** Reads the account again and checks the actor still outranks the role it holds now. */
  private async reauthorize(
    actor: AdminActorInput,
    tenantId: string,
    userId: string
  ): Promise<UnlockedRow> {
    const row = readRow(
      await this.readAccount(tenantId, userId),
      tenantId,
      this.options.blockedStatuses
    )
    assertOutranks(actor, row.role, this.options.roles.hierarchy)
    return row
  }

  /**
   * Removes the row over the role `first` was read with, reading and authorizing again when the role
   * changed meanwhile, so a promotion the actor does not outrank is never removed.
   */
  private async removeRow(
    actor: AdminActorInput,
    directory: IUserDirectoryRepository,
    first: UnlockedRow
  ): Promise<void> {
    let row = first
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
      const answer = await this.deleteOver(directory, row)
      if (answer === 'ok') return
      if (answer !== 'role_changed') throw refusal(answer)
      row = await this.reauthorize(actor, row.tenantId, row.id)
    }
    throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
  }

  /**
   * Asks the directory to remove the row over the role it was read with. A directory that throws may
   * have committed before it did, so the account is read again: one the store no longer has is a
   * removal that happened, answered `ok`. An account still there, a row of another id, a read that
   * throws and a replica that lags all rethrow the directory's own error.
   *
   * The read cannot tell this call's commit from another removal of the same account, so in that
   * case `afterAccountDeletion` may run twice and the host's handler must be idempotent.
   */
  private async deleteOver(
    directory: IUserDirectoryRepository,
    row: UnlockedRow
  ): Promise<DeleteAnswer> {
    try {
      return await directory.deleteGuarded?.({
        tenantId: row.tenantId,
        userId: row.id,
        expectedRole: row.role,
        protectedRole: this.protectedRole,
        blockedStatuses: blockedForDirectory(
          this.options.blockedStatuses,
          this.statuses,
          row.status
        )
      })
    } catch (failure: unknown) {
      if (await this.isGone(row)) return 'ok'
      throw failure
    }
  }

  /** Whether the store answers that the account does not exist; a failed read is not that answer. */
  private async isGone(row: UnlockedRow): Promise<boolean> {
    try {
      const found = await this.users.findById({ id: row.id, tenantId: row.tenantId })
      return found === null || found === undefined
    } catch {
      return false
    }
  }

  private async readAccount(tenantId: string, userId: string): Promise<NonNullable<Account>> {
    const found = await this.users.findById({ id: userId, tenantId })
    if (found === null || found === undefined || found.id !== userId) {
      throw new AuthException(AUTH_ERROR_CODES.USER_NOT_FOUND)
    }
    return found
  }

  /**
   * Refuses, before anything is removed, an account that is certainly the last active holder of the
   * protected role: the first page of the tenant's holders names no other account outside a blocked
   * status and has no next page. A next page leaves the case to the directory, which decides inside the
   * write that removes the row, as it does for a holder another removal takes in the meantime.
   */
  private async assertNotOnlyHolder(
    directory: IUserDirectoryRepository,
    row: UnlockedRow
  ): Promise<void> {
    if (row.role !== this.protectedRole || row.isBlocked) return
    const page = readPage(
      await directory.list({
        tenantId: row.tenantId,
        roles: [this.protectedRole],
        limit: HOLDER_PAGE
      }),
      HOLDER_PAGE
    )
    const others = page.items
      .map((item) => readRow(item, row.tenantId, this.options.blockedStatuses))
      .filter((holder) => holder.id !== row.id && !holder.isBlocked)
    if (others.length === 0 && page.nextCursor === null) {
      throw new AuthException(AUTH_ERROR_CODES.LAST_ADMIN)
    }
  }

  /** Asks the host's `beforeAccountDeletion`; a refusal or a throw stops the removal. */
  private async assertAllowed(account: NonNullable<Account>, context: HookContext): Promise<void> {
    const { passwordHash: _hash, mfaSecret: _secret, mfaRecoveryCodes: _codes, ...safe } = account
    const verdict = await this.hooks?.beforeAccountDeletion?.(safe satisfies SafeAuthUser, context)
    if (verdict !== undefined && !verdict.allowed) {
      throw new AuthException(AUTH_ERROR_CODES.FORBIDDEN, [
        { field: 'account', message: verdict.reason ?? 'Account deletion was refused' }
      ])
    }
  }

  /**
   * Drops what the library keeps about the account outside its sessions: a pending MFA enrolment, the
   * one-time codes of a pending verification or reset and the tenant's pending invitation, which are
   * keyed by address and not by account, and the cached status.
   */
  private async dropLibraryRecords(row: UnlockedRow): Promise<void> {
    const { tenantId } = row
    const address = hmacSha256(otpSubject(tenantId, row.email), this.options.hmacKey)
    await this.mfa?.discardSetup(row.id, tenantId)
    await this.dropCode('email_verification', address)
    await this.dropCode('password_reset', address)
    await this.removal.withdrawInvitation({ tenantId, email: row.email })
    await this.accountStatus.invalidate({ userId: row.id, tenantId })
  }

  /**
   * Stores the rows of the sweeps that ran before a step failed. The failure being raised is the
   * caller's error, so a refused row is dropped rather than replacing it.
   */
  private async storeRowsAfterFailure(rows: ReadonlyArray<DeferredStep>): Promise<void> {
    try {
      await attemptInOrder(rows)
    } catch {
      this.logger.warn('AUTH_STORE_FAILED sessions_revoked_row')
    }
  }

  /**
   * Ends the sessions once more now that the row is gone: a sign-in that finished between the first
   * revocation and the removal holds a live access token and refresh session of an account that no
   * longer exists. The account is deleted, so a failed sweep only logs; the step it answers stores the
   * sweep's row, and its refusal is raised with the others by {@link announce}.
   */
  private async revokeAfterRemoval(
    tenantId: string,
    userId: string
  ): Promise<DeferredStep | undefined> {
    try {
      return await this.removal.revokeSessions({ userId, tenantId })
    } catch {
      this.logger.warn('AUTH_STORE_FAILED session_revocation')
      return undefined
    }
  }

  /** Drops the cached status again once the row is gone; the account is deleted, so a failure only logs. */
  private async dropCachedStatus(tenantId: string, userId: string): Promise<void> {
    try {
      await this.accountStatus.invalidate({ userId, tenantId })
    } catch {
      this.logger.warn('AUTH_STORE_FAILED cache_invalidation')
    }
  }

  /**
   * Tells `afterAccountDeletion` without awaiting it, then stores the `account_deleted` row and after
   * it the row of each session sweep, attempting all of them. A refused append in `required` mode comes
   * back instead of being raised, the first refusal of the three, so the audit still closes `succeeded`
   * for a row that is gone, and `deleteUser` raises it once the audit has closed.
   */
  private async announce(
    row: UnlockedRow,
    context: HookContext,
    sweeps: ReadonlyArray<DeferredStep>
  ): Promise<{ error: unknown } | undefined> {
    const after = this.hooks?.afterAccountDeletion?.bind(this.hooks)
    if (after !== undefined) {
      const account = { id: row.id, tenantId: row.tenantId, email: row.email }
      void (async (): Promise<void> => {
        try {
          await after(account, context)
        } catch {
          this.logger.warn('AUTH_HOOK_FAILED afterAccountDeletion')
        }
      })()
    }
    try {
      await attemptInOrder([
        (): Promise<void> => this.removal.logDeleted({ userId: row.id, tenantId: row.tenantId }),
        ...sweeps
      ])
      return undefined
    } catch (error: unknown) {
      return { error }
    }
  }
}

/** The request metadata a hook receives for a removal no request made: the account, on the dashboard plane, and who removed it. */
function hookContext(row: UnlockedRow, actor: AdminAuditActor): HookContext {
  return {
    userId: row.id,
    email: row.email,
    tenantId: row.tenantId,
    plane: 'dashboard',
    ip: '',
    userAgent: '',
    sanitizedHeaders: {},
    actor
  }
}
