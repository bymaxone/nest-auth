/**
 * @fileoverview The administrative reads on accounts: the directory, its counts and one account in full.
 *
 * Every method takes its caller as an actor from the host's verified token and checks the tenant itself, so
 * a controller that forwards a tenant from a path or a body cannot widen the scope. The library mounts no
 * route: who may call is the host's decision.
 *
 * @layer Admin
 */

import { Inject, Injectable, Optional } from '@nestjs/common'

import {
  AUTH_ERROR_CODES,
  AuthException,
  AuthService,
  BYMAX_AUTH_OPTIONS,
  MembershipService,
  SessionService
} from '@bymax-one/nest-auth'
import type {
  IUserDirectoryRepository,
  IUserRepository,
  ResolvedOptions,
  UserDirectoryCounts
} from '@bymax-one/nest-auth'

import type { AccountRef } from './account-action-support'
import { AccountActions } from './account-actions'
import {
  DEFAULT_PAGE_SIZE,
  invalid,
  MAX_PAGE_SIZE,
  optionalInput,
  readListFilters,
  readTenantIds,
  text
} from './account-admin-input'
import type { RawListParams } from './account-admin-input'
import { isOfAnotherTenant, readCounts, readPage, readRow } from './account-admin-rows'
import type { UnlockedRow } from './account-admin-rows'
import type {
  AdminAccountConfig,
  AdminMembershipView,
  AdminUserDetail,
  AdminUserPage,
  AdminUserSummary,
  RequireReverificationOptions,
  ReverificationResult,
  SessionRevocationInput
} from './account-admin.types'
import { AccountDeletionActions } from './account-deletion-actions'
import { AccountSecurityActions } from './account-security-actions'
import { AccountSessionActions } from './account-session-actions'
import { assertActor } from './admin-actor'
import type { AdminActorInput } from './admin-actor'
import { AdminAuditRunner } from './admin-audit-runner'
import {
  BYMAX_AUTH_ADMIN_DIRECTORY,
  BYMAX_AUTH_ADMIN_USERS,
  BYMAX_AUTH_ADMIN_STATUSES,
  assertSuspendedIsBlocked
} from './admin-options'
import type { AdminStatuses } from './admin-options'
import { maskAddress } from './mask-address'

/** The tenant-scoped read parameters: the filters, and the tenant. */
export type ListUsersInput = RawListParams & { tenantId: string }

/** The most memberships and sole-owned workspaces one account detail lists. */
const DETAIL_PAGE = 100
/** Most membership pages one detail read follows. */
const MEMBERSHIP_PAGES = 5

/** What the account directory reads of the authentication module's options. */
type DirectoryOptions = Pick<
  ResolvedOptions,
  'roles' | 'blockedStatuses' | 'sessions' | 'workspaces'
>

/** The administrative reads on accounts. */
@Injectable()
export class AuthAccountAdminService {
  constructor(
    private readonly audit: AdminAuditRunner,
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: DirectoryOptions,
    @Inject(BYMAX_AUTH_ADMIN_USERS) private readonly users: IUserRepository,
    @Inject(BYMAX_AUTH_ADMIN_STATUSES) private readonly statuses: AdminStatuses,
    private readonly actions: AccountActions,
    private readonly sessionActions: AccountSessionActions,
    private readonly securityActions: AccountSecurityActions,
    private readonly deletionActions: AccountDeletionActions,
    @Optional()
    @Inject(BYMAX_AUTH_ADMIN_DIRECTORY)
    private readonly directory?: IUserDirectoryRepository,
    @Optional() private readonly memberships?: MembershipService
  ) {
    // Only the directory reads use `statuses.suspended`; a host without one keeps its own `blockedStatuses`.
    if (directory !== undefined) assertSuspendedIsBlocked(statuses, options.blockedStatuses)
  }

  /**
   * Reports what this deployment can do, so a dashboard shows only that.
   *
   * @returns Which optional parts are wired, the page bounds, the status names and the roles.
   */
  describeConfig(): AdminAccountConfig {
    return {
      isDirectoryConfigured: this.directory !== undefined,
      isSessionsEnabled: this.options.sessions.enabled,
      isWorkspacesEnabled: this.options.workspaces !== undefined,
      isAccountDeletionConfigured: typeof this.directory?.deleteGuarded === 'function',
      maxPageSize: MAX_PAGE_SIZE,
      defaultPageSize: DEFAULT_PAGE_SIZE,
      statuses: { ...this.statuses },
      roles: Object.keys(this.options.roles.hierarchy)
    }
  }

  /**
   * Lists one tenant's accounts, newest first, each with its lockout state.
   *
   * @param params - The tenant, the filters and the page. `limit` defaults to 25 and above 100 is refused.
   * @param actor - The caller. A dashboard actor must belong to `params.tenantId`.
   * @returns One page and the cursor of the next.
   * @throws {@link AuthException} `auth.forbidden` for another tenant, `auth.validation` for a bad
   *   parameter, `auth.feature_not_configured` without a directory repository.
   */
  async listUsers(params: ListUsersInput, actor: AdminActorInput): Promise<AdminUserPage> {
    const tenantId = this.scopeOf(params, actor)
    const directory = this.requireDirectory()
    const filters = readListFilters(params, this.options.roles.hierarchy)
    const page = readPage(await directory.list({ tenantId, ...filters }), filters.limit)
    return this.present(page, tenantId)
  }

  /**
   * Counts one tenant's accounts by status and role.
   *
   * @param params - The tenant and an optional text filter.
   * @param actor - The caller, as for {@link listUsers}.
   * @returns The counts.
   */
  async countUsers(
    params: { tenantId: string; query?: unknown },
    actor: AdminActorInput
  ): Promise<UserDirectoryCounts> {
    const tenantId = this.scopeOf(params, actor)
    const directory = this.requireDirectory()
    const query = params.query === undefined ? undefined : text(params.query)
    return readCounts(
      await directory.count({ tenantId, ...(query === undefined ? {} : { query }) })
    )
  }

  /**
   * Lists accounts across tenants. Only a platform administrator may call it.
   *
   * @param params - The filters and the page, and `tenantIds` (at most 50) to narrow the read.
   * @param actor - The caller; a dashboard actor answers `auth.forbidden`.
   * @returns One page and the cursor of the next.
   * @throws {@link AuthException} `auth.feature_not_configured` when the repository has no `listAcrossTenants`.
   */
  async listUsersAcrossTenants(
    params: RawListParams,
    actor: AdminActorInput
  ): Promise<AdminUserPage> {
    // A dashboard actor names no tenant here, so `assertActor` refuses it; only a platform actor passes.
    assertActor(actor, {})
    const directory = this.requireDirectory()
    const list = directory.listAcrossTenants
    if (typeof list !== 'function') throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    const tenantIds = readTenantIds(params.tenantIds)
    const filters = readListFilters(params, this.options.roles.hierarchy)
    const page = readPage(
      await list.call(directory, { ...filters, ...(tenantIds === undefined ? {} : { tenantIds }) }),
      filters.limit
    )
    return this.present(page, tenantIds)
  }

  /**
   * Counts accounts across tenants. Only a platform administrator may call it.
   *
   * @param params - An optional text filter.
   * @param actor - The caller; a dashboard actor answers `auth.forbidden`.
   * @returns The counts and the number of tenants.
   * @throws {@link AuthException} `auth.validation` for params that are not an object (`null`, `undefined`, a
   *   string or an array); `auth.feature_not_configured` when the repository has no `countAcrossTenants`.
   */
  async countUsersAcrossTenants(
    params: { query?: unknown },
    actor: AdminActorInput
  ): Promise<UserDirectoryCounts & { tenants: number }> {
    assertActor(actor, {})
    const input = optionalInput(params)
    if (input === undefined) throw invalid()
    const directory = this.requireDirectory()
    const count = directory.countAcrossTenants
    if (typeof count !== 'function')
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    const rawQuery: unknown = Reflect.get(input, 'query')
    const query = rawQuery === undefined ? undefined : text(rawQuery)
    const answer = await count.call(directory, query === undefined ? {} : { query })
    const tenants = (answer as { tenants?: unknown } | null)?.tenants
    if (typeof tenants !== 'number' || !Number.isSafeInteger(tenants) || tenants < 0) {
      throw new AuthException(AUTH_ERROR_CODES.INTERNAL)
    }
    return { ...readCounts(answer), tenants }
  }

  /**
   * Reads one account with its sessions and workspaces. The read is audited as `auth.user.viewed`, so a
   * host with no `onAdminAction` hook answers `503 auth.audit_unavailable`.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller. A dashboard actor must belong to `ref.tenantId`.
   * @returns The account, its masked sessions and its workspaces.
   * @throws {@link AuthException} `auth.user_not_found` when the tenant has no such account.
   */
  async getUser(
    ref: { tenantId: string; userId: string },
    actor: AdminActorInput
  ): Promise<AdminUserDetail> {
    const tenantId = this.scopeOf(ref, actor)
    const userId = text(ref.userId)
    const caller = assertActor(actor, { tenantId })
    return await this.audit.run(
      { action: 'auth.user.viewed', actor: caller, target: { type: 'user', id: userId, tenantId } },
      () => this.detail(tenantId, userId)
    )
  }

  /**
   * Suspends an account and ends its sessions. The signature follows the reads: `(ref, actor, input)`.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who may not name itself.
   * @param input - An optional `reason` of at most 500 characters, forwarded to the audit hook only.
   * @returns The account as it stands afterwards.
   * @throws {@link AuthException} `auth.validation` for an `input` that is neither absent, `null` nor an object
   *   that is not an array (a bare string, say), and for a `reason` that is not a string of at most 500
   *   characters; `auth.last_admin` for the last active holder of the protected role.
   */
  async suspendUser(
    ref: { tenantId: string; userId: string },
    actor: AdminActorInput,
    input?: { reason?: unknown }
  ): Promise<AdminUserSummary> {
    return await this.actions.suspend(ref, actor, input)
  }

  /**
   * Reactivates a suspended account: every session ends first, and if that fails the account stays suspended
   * and the call fails. An active account revokes nothing.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller.
   * @returns The account as it stands afterwards.
   */
  async reactivateUser(
    ref: { tenantId: string; userId: string },
    actor: AdminActorInput
  ): Promise<AdminUserSummary> {
    return await this.actions.reactivate(ref, actor)
  }

  /**
   * Changes an account's role; its access tokens stop working at once and the next refresh carries the new role.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who may not name itself nor grant a role its own does not include.
   * @param input - The new `role`, a key of `roles.hierarchy`.
   * @returns The account as it stands afterwards.
   * @throws {@link AuthException} `auth.last_admin` for the last active holder of the protected role.
   */
  async changeUserRole(
    ref: { tenantId: string; userId: string },
    actor: AdminActorInput,
    input: { role: unknown }
  ): Promise<AdminUserSummary> {
    return await this.actions.changeRole(ref, actor, input)
  }

  /**
   * Clears an account's brute-force lockout.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who must outrank the account's role.
   * @returns The account as it stands afterwards.
   */
  async unlockUser(ref: AccountRef, actor: AdminActorInput): Promise<AdminUserSummary> {
    return await this.sessionActions.unlock(ref, actor)
  }

  /**
   * Ends every session of an account and every access token it holds.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who must outrank the account's role.
   * @returns The account as it stands afterwards.
   */
  async revokeUserSessions(ref: AccountRef, actor: AdminActorInput): Promise<AdminUserSummary> {
    return await this.sessionActions.revokeAll(ref, actor)
  }

  /**
   * Ends one session of an account.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who must outrank the account's role.
   * @param input - Exactly one of `sessionId`, the `id` an `AdminSessionView` carries (what `getUser`
   *   returns), or `sessionHash`; both or neither answers `auth.validation`. A `sessionId` needs
   *   `sessions.enabled`: nothing lists the sessions without it, so every `sessionId` answers
   *   `auth.session_not_found`, a live session included.
   * @returns The account as it stands afterwards.
   * @throws {@link AuthException} `auth.session_not_found` when the account owns no such session (a `sessionId` goes stale when the
   *   session refreshes: read the account again and use the new id),
   *   `auth.account_state_conflict` when two of its sessions share the `sessionId`.
   */
  async revokeUserSession(
    ref: AccountRef,
    actor: AdminActorInput,
    input: SessionRevocationInput
  ): Promise<AdminUserSummary> {
    return await this.sessionActions.revokeOne(ref, actor, input)
  }

  /**
   * Removes an account's second factor and ends its sessions and access tokens.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who must outrank the account's role and may not name itself.
   * @returns The account as it stands afterwards.
   * @throws {@link AuthException} `auth.feature_not_configured` when MFA is not configured.
   */
  async resetUserMfa(ref: AccountRef, actor: AdminActorInput): Promise<AdminUserSummary> {
    return await this.securityActions.resetMfa(ref, actor)
  }

  /**
   * Marks an account's address unverified and, when `emailVerification.required` is on, ends its access
   * tokens, so the next sign-in asks for it again. With `send` it then hands the account a new code.
   *
   * The flag is written first, the access tokens ended (so a failing cache drop cannot leave them live), the
   * cached account status dropped, then the code sent. A step that fails fails the call and audits it as failed with the earlier steps done; calling
   * again is safe.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who must outrank the account's role and may not name itself.
   * @param options - `send` hands the account a verification code after the steps above.
   * @returns The account as it stands afterwards. `accessChanged` is true when the access tokens were
   *   ended, which is when `emailVerification.required` is on. `sent` is present only with `send`, true
   *   only when the code was stored and its send started, not that the provider took it; a cooldown already taken answers `false`.
   * @throws {@link AuthException} `auth.validation` for `options` that are neither absent, `null` nor an object
   *   that is not an array, and for a `send` that is not a boolean; nothing is written first.
   */
  async requireEmailReverification(
    ref: AccountRef,
    actor: AdminActorInput,
    options?: RequireReverificationOptions
  ): Promise<ReverificationResult> {
    return await this.securityActions.requireReverification(ref, actor, options)
  }

  /**
   * Sends an account a verification code again, under the cooldown of the account's own request and in
   * the tenant of `ref`, whatever a `tenantIdResolver` would decide from a request.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who must outrank the account's role.
   * @returns The account as it stands afterwards, and `sent`: true only when the code was stored and its send started, not that the provider took it;
   *   a cooldown already taken, no provider and an account verified in the meantime
   *   answer `false`; no provider and a code that could not be stored still hold the cooldown, so a repeat
   *   inside it also answers `false`.
   * @throws {@link AuthException} `auth.account_state_conflict` when the address is already verified.
   */
  async resendVerification(
    ref: AccountRef,
    actor: AdminActorInput
  ): Promise<AdminUserSummary & { sent: boolean }> {
    return await this.securityActions.resendVerification(ref, actor)
  }

  /**
   * Removes an account: its memberships, its sessions, the library's records of it and the row, in the
   * order the account's own deletion runs them. The account is not notified.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who must outrank the account's role and may not name itself.
   * @throws {@link AuthException} `auth.feature_not_configured` when the directory has no `deleteGuarded`,
   *   `auth.last_admin` for the last active holder of the protected role, `auth.last_owner` while the
   *   account is the only owner of a workspace, and `auth.forbidden` when `beforeAccountDeletion` refuses.
   */
  async deleteUser(ref: AccountRef, actor: AdminActorInput): Promise<void> {
    await this.deletionActions.deleteUser(ref, actor)
  }

  /** The tenant a call names, after the caller was checked against it. */
  private scopeOf(params: { tenantId: unknown }, actor: AdminActorInput): string {
    const tenantId = text(Reflect.get(Object(params), 'tenantId'))
    assertActor(actor, { tenantId })
    return tenantId
  }

  private requireDirectory(): IUserDirectoryRepository {
    if (this.directory === undefined)
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    return this.directory
  }

  /** Reads each row of a page and annotates it with its lockout. */
  private async present(
    page: { items: unknown[]; nextCursor: string | null },
    scope: string | readonly string[] | undefined
  ): Promise<AdminUserPage> {
    const rows = page.items.map((item) => readRow(item, scope, this.options.blockedStatuses))
    // Every read starts before any is awaited, and each failure is held until its turn, so a slow row
    // neither serialises the page nor leaves a later rejection unhandled. `Promise.all` is not read here:
    // the sources wait with `await` alone.
    const started = rows.map(async (row) => {
      try {
        return { value: await this.withLockout(row) }
      } catch (error: unknown) {
        return { error }
      }
    })
    const items: AdminUserSummary[] = []
    for (const answer of started) {
      const settled = await answer
      if ('error' in settled) throw settled.error
      items.push(settled.value)
    }
    return { items, nextCursor: page.nextCursor }
  }

  private async withLockout(row: UnlockedRow): Promise<AdminUserSummary> {
    const seconds = await this.auth.getAccountLockoutSeconds(row.email, row.tenantId)
    return { ...row, lockout: { isLocked: seconds > 0, retryAfterSeconds: Math.max(0, seconds) } }
  }

  private async detail(tenantId: string, userId: string): Promise<AdminUserDetail> {
    const found = await this.users.findById({ id: userId, tenantId })
    // A row of another tenant is a row the tenant does not have; a row that names no tenant at all is the
    // host's fault, which `readRow` refuses as `auth.internal`.
    if (found === null || found === undefined || isOfAnotherTenant(found, tenantId))
      throw new AuthException(AUTH_ERROR_CODES.USER_NOT_FOUND)
    const row = readRow(found, tenantId, this.options.blockedStatuses)
    if (row.id !== userId) throw new AuthException(AUTH_ERROR_CODES.USER_NOT_FOUND)
    const summary = await this.withLockout(row)
    const sessions = await this.sessionViews(tenantId, userId)
    return { ...summary, sessions, ...(await this.workspaceViews(tenantId, userId)) }
  }

  private async sessionViews(
    tenantId: string,
    userId: string
  ): Promise<AdminUserDetail['sessions']> {
    if (!this.options.sessions.enabled) return null
    const listed = await this.sessions.listSessions({ userId, tenantId })
    return listed.map((session) => ({
      id: session.id,
      device: session.device,
      ipMasked: maskAddress(session.ip),
      createdAt: new Date(session.createdAt).toISOString(),
      lastActivityAt: new Date(session.lastActivityAt).toISOString()
    }))
  }

  private async workspaceViews(
    tenantId: string,
    userId: string
  ): Promise<Pick<AdminUserDetail, 'memberships' | 'soleOwnedWorkspaces'>> {
    const service = this.memberships
    if (this.options.workspaces === undefined || service === undefined) {
      return { memberships: null, soleOwnedWorkspaces: null }
    }
    const sole = await service.listSoleOwnedWorkspaces(tenantId, userId, { limit: DETAIL_PAGE })
    return {
      memberships: await this.activeMemberships(service, tenantId, userId),
      soleOwnedWorkspaces: sole.items.map((workspace) => ({
        id: workspace.id,
        name: workspace.name,
        status: workspace.status
      }))
    }
  }

  /**
   * Collects up to {@link DETAIL_PAGE} active memberships of active workspaces, following the
   * cursor for at most {@link MEMBERSHIP_PAGES} pages, so the read stays bounded: an active
   * membership that follows more than that many pages of inactive ones is not listed.
   */
  private async activeMemberships(
    service: MembershipService,
    tenantId: string,
    userId: string
  ): Promise<AdminMembershipView[]> {
    const found: AdminMembershipView[] = []
    let cursor: string | undefined
    for (let pageNumber = 0; pageNumber < MEMBERSHIP_PAGES; pageNumber += 1) {
      const mine = await service.listMine(tenantId, userId, {
        limit: DETAIL_PAGE,
        ...(cursor === undefined ? {} : { cursor })
      })
      for (const item of mine.items) {
        if (item.status !== 'active' || item.workspace.status !== 'active') continue
        found.push({
          workspaceId: item.workspaceId,
          workspaceName: item.workspace.name,
          role: item.role,
          status: item.status
        })
      }
      if (found.length >= DETAIL_PAGE) return found.slice(0, DETAIL_PAGE)
      if (mine.nextCursor === null || mine.nextCursor === undefined) return found
      cursor = mine.nextCursor
    }
    return found
  }
}
