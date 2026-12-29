/**
 * @fileoverview The membership side of the workspace lifecycle: listings, role changes, removal,
 * leaving and ownership transfer.
 *
 * @layer Service
 */

import { Inject, Injectable, Optional } from '@nestjs/common'

import {
  BYMAX_AUTH_OPTIONS,
  GUARDED_MEMBERSHIP_REPOSITORY,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import type { ResolvedWorkspaceOptions } from '../config/workspace-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { ActingMember, WorkspaceActor } from '../interfaces/acting-member.interface'
import type { HookContext } from '../interfaces/auth-hooks.interface'
import type {
  AuthMembership,
  IMembershipRepository,
  MemberChangeResult,
  MembershipPage,
  MembershipWithWorkspace,
  RemovedMembership
} from '../interfaces/membership-repository.interface'
import type { IUserRepository } from '../interfaces/user-repository.interface'
import type { WorkspaceAuditEvent } from '../interfaces/workspace-audit.interface'
import type { AuthWorkspace, WorkspaceRef } from '../interfaces/workspace-repository.interface'
import { mapBounded } from '../utils/bounded-all'
import { hasOwn } from '../utils/captured-builtins'
import { inWorkspace, ownMembership } from '../utils/host-scope'
import { assertRootIsStandard } from '../utils/object-prototype-guard'
import { hasRole } from '../utils/roles.util'
import { checked, pinned, PinnedAll } from '../utils/settle'
import { reportAfter } from '../utils/settle-writes'
import { WorkspaceAccessService } from './workspace-access.service'
import { WorkspaceEventsService } from './workspace-events.service'

/** The most rows one page may hold. */
export const MAX_PAGE_SIZE = 100

/**
 * The most pages the sole-owner read takes from the store: 20 pages of up to {@link MAX_PAGE_SIZE}
 * workspaces, so 2,000 rows. A store that keeps answering a cursor with nothing but filtered rows
 * (another tenant, pending deletion, deleted) would otherwise hold a request open without end.
 */
export const MAX_SOLE_OWNED_PAGES = 20

/**
 * What the sole-owner read found: the workspaces the account alone owns, and whether the read
 * reached the end of the store's pages. A read that stopped with a page still to come cannot say
 * the rows are all there are.
 */
export interface SoleOwnedScan {
  /** The blocking workspaces, one more than a page at most. */
  rows: Array<{ id: string; name: string; status: AuthWorkspace['status'] }>
  /** `false` when the read ended before the last page. */
  complete: boolean
}

/** Rows per page when the caller names none. */
export const DEFAULT_PAGE_SIZE = 50

/** The audit events a removal produces: an administrator removing a member, or a member leaving. */
type MemberRemovalEvent = WorkspaceAuditEvent & { type: 'member.removed' | 'member.left' }

/** A member's workspaces, and the one they last switched to. */
export interface MyWorkspaces extends MembershipPage<MembershipWithWorkspace> {
  lastActiveWorkspaceId: string | null
}

/**
 * Brings a requested page size into the range the ports accept.
 *
 * @param limit - What the caller asked for.
 * @returns A whole number from 1 to 100; the default when none was asked.
 */
export function pageSize(limit: number | undefined): number {
  if (limit === undefined || !Number.isInteger(limit)) return DEFAULT_PAGE_SIZE
  return Math.min(Math.max(limit, 1), MAX_PAGE_SIZE)
}

/**
 * Thrown by {@link MembershipService.removeAllForUser} when the memberships were removed but the
 * cached access of some of them could not be dropped. The removal is committed, so calling it again
 * finds nothing to remove: the host re-runs `WorkspaceAccessService.invalidateMembership` for each
 * entry of {@link MembershipBumpFailedError.failed}, or waits out `membershipCacheTtlSeconds`.
 */
export class MembershipBumpFailedError extends Error {
  /**
   * @param removed - Every membership the removal deleted.
   * @param failed - The ones whose cached access could not be dropped.
   * @param cause - The first error a bump failed with.
   */
  constructor(
    readonly removed: readonly RemovedMembership[],
    readonly failed: readonly RemovedMembership[],
    override readonly cause: unknown
  ) {
    super('The memberships were removed but their cached access could not be dropped.')
    this.name = 'MembershipBumpFailedError'
  }
}

/**
 * Changes who belongs to a workspace and what they may do there.
 *
 * Every write is made by the repository together with its audit event, and the last-owner rule is
 * decided there, in the same transaction as the write. A successful write bumps the affected
 * members' cache versions, so a change takes effect on their next request, and a bump that fails
 * surfaces as an error. The hook is told afterwards.
 *
 * The role ceiling. The owner role may grant, change and remove any role, other owners included
 * (the repository still refuses to leave a workspace with none). Every other role acts only
 * STRICTLY below itself: it may grant a role it includes, never its own, and may change or remove a
 * member whose role it includes, never a peer holding the same role and never anyone above. A member
 * therefore cannot change their own role (leaving is its own action), and an editor cannot make
 * another editor or remove one.
 *
 * The ceiling is judged from roles read before the write, so the write carries them: the member's
 * `expectedRole` and the actor's role, which the repository checks in the write's own transaction. A
 * member promoted, or an actor demoted, between the read and the write is answered `not_found` or
 * `actor_changed` and nothing changes. A repository that ignores both keeps that window open.
 *
 * A write whose cache bump failed throws, and retrying a role change repeats the bump. A removal is
 * different: once the member is gone the retry answers `auth.workspace_not_found`, so the stale
 * access ends when `workspaces.membershipCacheTtlSeconds` elapses, or at once through
 * `WorkspaceAccessService.invalidateMembership`.
 */
@PinnedAll()
@Injectable()
export class MembershipService {
  private readonly group: ResolvedWorkspaceOptions

  constructor(
    @Inject(GUARDED_MEMBERSHIP_REPOSITORY) private readonly memberships: IMembershipRepository,
    @Inject(WorkspaceAccessService) private readonly access: WorkspaceAccessService,
    @Inject(WorkspaceEventsService) private readonly events: WorkspaceEventsService,
    @Inject(BYMAX_AUTH_OPTIONS) options: ResolvedOptions,
    // Read to refuse a hand-over to an account whose deletion is scheduled; without it that check is skipped.
    @Inject(GUARDED_USER_REPOSITORY)
    @Optional()
    private readonly users: IUserRepository | null = null
  ) {
    if (options.workspaces === undefined) {
      throw new Error('[BymaxAuthModule] MembershipService needs workspaces.enabled.')
    }
    this.group = options.workspaces
  }

  /**
   * Lists the caller's own active memberships with their workspaces, and the workspace they last
   * switched to.
   *
   * @param tenantId - The caller's tenant.
   * @param userId - The caller; only their own memberships are ever listed.
   * @param page - The cursor and size.
   * @returns One page and the last-used workspace id, `null` when none is recorded.
   */
  async listMine(
    tenantId: string,
    userId: string,
    page: { cursor?: string; limit?: number } = {}
  ): Promise<MyWorkspaces> {
    const listed = await pinned(
      this.memberships.listForUser({
        tenantId,
        userId,
        ...(page.cursor === undefined ? {} : { cursor: page.cursor }),
        limit: pageSize(page.limit)
      })
    )
    const lastActiveWorkspaceId =
      (await pinned(this.memberships.getLastActiveWorkspaceId?.({ tenantId, userId }))) ?? null
    const items = listed.items.filter(
      (item) =>
        item.tenantId === tenantId &&
        item.userId === userId &&
        item.workspace.tenantId === tenantId &&
        item.workspace.id === item.workspaceId
    )
    return checked({ ...listed, items, lastActiveWorkspaceId })
  }

  /**
   * Lists a workspace's members, in every membership status.
   *
   * @param ref - The workspace.
   * @param page - The cursor and size.
   * @returns One page.
   */
  async listMembers(
    ref: WorkspaceRef,
    page: { cursor?: string; limit?: number } = {}
  ): Promise<MembershipPage<AuthMembership>> {
    const listed = await pinned(
      this.memberships.listForWorkspace({
        ...ref,
        ...(page.cursor === undefined ? {} : { cursor: page.cursor }),
        limit: pageSize(page.limit)
      })
    )
    return checked({ ...listed, items: listed.items.filter((row) => inWorkspace(row, ref)) })
  }

  /**
   * Counts a workspace's active members.
   *
   * @param ref - The workspace.
   * @returns The count, `null` when the host's repository does not count.
   */
  async countMembers(ref: WorkspaceRef): Promise<number | null> {
    const counted = await pinned(this.memberships.countForWorkspace?.(ref))
    return counted ?? null
  }

  /**
   * Counts the active members of several workspaces, at most ten counts in flight at a time.
   *
   * @param refs - The workspaces.
   * @returns One count per workspace, in order; `null` where the repository does not count.
   */
  countMembersOf(refs: readonly WorkspaceRef[]): Promise<Array<number | null>> {
    return mapBounded(refs, (ref) => this.countMembers(ref))
  }

  /**
   * Lists a member's workspaces, and counts each one's active members when asked.
   *
   * @param tenantId - The member's tenant.
   * @param userId - The member.
   * @param page - The cursor and size.
   * @param withCounts - Whether to count the members of every listed workspace.
   * @returns The page, and one count per listed workspace in order (`null` where the repository
   *   does not count); no counts when none were asked.
   */
  async listMineCounted(
    tenantId: string,
    userId: string,
    page: { cursor?: string; limit?: number },
    withCounts: boolean
  ): Promise<{ page: MyWorkspaces; counts?: Array<number | null> }> {
    const listed = await this.listMine(tenantId, userId, page)
    if (!withCounts) return checked({ page: listed })
    const counts = await this.countMembersOf(
      listed.items.map((item) => ({ tenantId, workspaceId: item.workspace.id }))
    )
    return checked({ page: listed, counts })
  }

  /**
   * Lists the workspaces a member alone owns, so a host can block or route an account deletion
   * that would orphan them.
   *
   * @param tenantId - The member's tenant.
   * @param userId - The member.
   * @param page - The cursor and size.
   * @returns One page of workspaces.
   */
  async listSoleOwnedWorkspaces(
    tenantId: string,
    userId: string,
    page: { cursor?: string; limit?: number } = {}
  ): Promise<MembershipPage<AuthWorkspace>> {
    const listed = await pinned(
      this.memberships.listSoleOwned({
        tenantId,
        userId,
        ownerRole: this.group.roles.ownerRole,
        ...(page.cursor === undefined ? {} : { cursor: page.cursor }),
        limit: pageSize(page.limit)
      })
    )
    return checked({
      ...listed,
      items: listed.items.filter((workspace) => workspace.tenantId === tenantId)
    })
  }

  /**
   * Removes every membership of an account that is about to be deleted or anonymised: in every
   * membership status and every workspace, with one `member.removed` event per removal and the
   * cached access of each dropped.
   *
   * Refuses while the account is the only owner of an active or suspended workspace, so the host can
   * transfer ownership or schedule deletion first. A workspace pending deletion does not block:
   * no one can finalize it early, so the owner's membership there is removed too. A co-owner can still
   * restore it; when the removed account was the only owner no member can (an operator can: it returns
   * `active`, ownerless), and the finalize job deletes it after its grace.
   *
   * @param tenantId - The account's tenant.
   * @param userId - The account.
   * @param actorUserId - Who authorizes the deletion: the account, an administrator, or `null` for a
   *   job. No workspace role does, so none is checked.
   * @param context - Request metadata for the hook.
   * @returns The memberships removed.
   * @throws {AuthException} `auth.last_owner`, with `details.workspaces`, while a workspace would be
   *   left without an owner; nothing is removed.
   * @throws {MembershipBumpFailedError} When the removal committed but a cache bump failed.
   */
  async removeAllForUser(
    tenantId: string,
    userId: string,
    actorUserId: string | null,
    context: HookContext
  ): Promise<RemovedMembership[]> {
    await pinned(this.assertNoSoleOwned(tenantId, userId))
    const at = now()
    const outcome = await pinned(
      this.memberships.removeAllForUser({
        tenantId,
        userId,
        ownerRole: this.group.roles.ownerRole,
        audit: { type: 'member.removed', tenantId, actorUserId, userId, at }
      })
    )
    if (outcome.result === 'last_owner') {
      throw new AuthException(AUTH_ERROR_CODES.LAST_OWNER, {
        workspaces: outcome.workspaceIds.map((id) => ({ id }))
      })
    }
    const failed: RemovedMembership[] = []
    let cause: unknown
    for (const removed of outcome.removed) {
      this.events.emit(
        {
          type: 'member.removed',
          tenantId,
          workspaceId: removed.workspaceId,
          actorUserId,
          userId,
          at
        },
        context
      )
      try {
        const ref = { tenantId, workspaceId: removed.workspaceId, userId }
        await pinned(this.access.invalidateMembership(ref))
      } catch (error) {
        if (failed.length === 0) cause = error
        failed.push(removed)
      }
    }
    if (failed.length > 0) throw new MembershipBumpFailedError(outcome.removed, failed, cause)
    return checked(outcome.removed)
  }

  /**
   * Changes a member's role.
   *
   * @param ref - The workspace.
   * @param userId - The member whose role changes.
   * @param role - The role to give.
   * @param actor - Who changes it, with the role they hold.
   * @param context - Request metadata for the hook.
   * @throws {AuthException} `auth.validation` for a role outside the hierarchy,
   *   `auth.insufficient_workspace_role` when the actor would grant or change above their own role,
   *   `auth.workspace_not_found` for a member who is not active, `auth.last_owner` when it would
   *   leave the workspace without an owner; `auth.validation` naming `userId` when the role is the
   *   owner role and the member's account is scheduled for deletion, as a hand-over refuses it.
   */
  async changeRole(
    ref: WorkspaceRef,
    userId: string,
    role: string,
    actor: WorkspaceActor,
    context: HookContext
  ): Promise<void> {
    const { hierarchy, ownerRole } = this.group.roles
    if (!hasOwn(hierarchy, role)) {
      throw new AuthException(AUTH_ERROR_CODES.VALIDATION, [
        { field: 'role', message: 'role must be one of the workspace roles' }
      ])
    }
    if (!this.outranks(actor.role, role)) {
      throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_WORKSPACE_ROLE)
    }
    const target = await pinned(this.activeMember(ref, userId, actor))
    if (target.role === role) {
      // Nothing to write. A retry of a change whose cache bump failed lands here, and it still has
      // to end the access the first attempt left cached.
      await pinned(this.access.invalidateMembership({ ...ref, userId }))
      return
    }
    // Only a role that really changes: a member who already holds the owner role and later
    // schedules a deletion keeps the retry above.
    if (role === ownerRole) await pinned(this.assertNotPendingDeletion(ref, userId))

    const event = {
      type: 'member.role_changed' as const,
      ...ref,
      actorUserId: actor.userId,
      userId,
      from: target.role,
      to: role,
      at: now()
    }
    const result = await pinned(
      this.memberships.changeRole({
        ...ref,
        userId,
        role,
        expectedRole: target.role,
        actor: { userId: actor.userId, expectedRole: actor.role },
        ownerRole,
        audit: event
      })
    )
    await pinned(this.settle(result, ref, [userId], () => this.events.emit(event, context)))
  }

  /**
   * Removes a member from a workspace.
   *
   * @param ref - The workspace.
   * @param userId - The member to remove.
   * @param actor - Who removes them, with the role they hold.
   * @param context - Request metadata for the hook.
   * @throws {AuthException} `auth.insufficient_workspace_role` when the member holds a role above
   *   the actor's, `auth.workspace_not_found` for a member who is not active, `auth.last_owner`
   *   when it would leave the workspace without an owner.
   */
  async remove(
    ref: WorkspaceRef,
    userId: string,
    actor: WorkspaceActor,
    context: HookContext
  ): Promise<void> {
    const target = await pinned(this.activeMember(ref, userId, actor))
    const event = {
      type: 'member.removed' as const,
      ...ref,
      actorUserId: actor.userId,
      userId,
      at: now()
    }
    await pinned(
      this.removeWith(ref, userId, event, context, {
        expectedRole: target.role,
        actor: { userId: actor.userId, expectedRole: actor.role }
      })
    )
  }

  /**
   * Lets a member leave a workspace.
   *
   * @param ref - The workspace.
   * @param userId - The member leaving.
   * @param context - Request metadata for the hook.
   * @throws {AuthException} `auth.last_owner` when they are the last owner: they must transfer
   *   ownership or delete the workspace first.
   */
  async leave(ref: WorkspaceRef, userId: string, context: HookContext): Promise<void> {
    const event = { type: 'member.left' as const, ...ref, actorUserId: userId, userId, at: now() }
    await pinned(this.removeWith(ref, userId, event, context))
  }

  /**
   * Hands ownership to another active member in one atomic step.
   *
   * Only an owner can hand it over. The repository decides the rest in one transaction: the giver
   * must still be an active owner, the receiver must be an active member of THIS workspace in this
   * tenant, and the giver's demotion is part of the same write, so there is never a moment with no
   * owner or with the giver demoted and the receiver not yet promoted.
   *
   * The refusal of a receiver whose own deletion is scheduled is judged before the write, so a
   * schedule that lands in between can leave a scheduled owner; the final deletion then answers
   * `blocked` and waits for the workspace to be settled.
   *
   * @param ref - The workspace.
   * @param actor - The owner handing it over, with the role they hold.
   * @param toUserId - The active member who becomes an owner.
   * @param demoteFromTo - The role the previous owner takes, or `null` to keep both as owners.
   * @param context - Request metadata for the hook.
   * @throws {AuthException} `auth.insufficient_workspace_role` when the actor is not an owner,
   *   `auth.validation` for a role outside the hierarchy, the owner role, a transfer to oneself or
   *   to a member who is not active in this workspace, `auth.workspace_not_found` when the giver is
   *   no longer an active owner.
   */
  async transferOwnership(
    ref: WorkspaceRef,
    actor: WorkspaceActor,
    toUserId: string,
    demoteFromTo: string | null,
    context: HookContext
  ): Promise<void> {
    this.assertMayTransfer(actor, toUserId, demoteFromTo)
    await pinned(this.assertTransferTarget(ref, toUserId))
    const { ownerRole } = this.group.roles
    const fromUserId = actor.userId
    const event = {
      type: 'ownership.transferred' as const,
      ...ref,
      actorUserId: fromUserId,
      fromUserId,
      toUserId,
      at: now()
    }
    const result = await pinned(
      this.memberships.transferOwnership({
        ...ref,
        fromUserId,
        toUserId,
        ownerRole,
        demoteFromTo,
        audit: event
      })
    )
    if (result === 'target_not_member') throw invalid('userId', 'userId must be an active member')
    await pinned(
      this.settle(result, ref, [fromUserId, toUserId], () => this.events.emit(event, context))
    )
  }

  /**
   * Refuses a hand-over to a member who is not ACTIVE in this workspace: a suspended member is a
   * member, but ownership is not theirs to receive.
   *
   * It is a read, so a caller can run it before a costly step; the repository still decides the same
   * thing in the write's own transaction.
   *
   * @param ref - The workspace.
   * @param toUserId - The member who would become an owner.
   * @throws {AuthException} `auth.validation` naming `userId` for a member who is absent or not
   *   active, or whose account is scheduled for deletion.
   */
  async assertTransferTarget(ref: WorkspaceRef, toUserId: string): Promise<void> {
    const target = ownMembership(
      await pinned(this.memberships.find({ ...ref, userId: toUserId })),
      ref,
      toUserId
    )
    if (target?.status !== 'active') throw invalid('userId', 'userId must be an active member')
    await pinned(this.assertNotPendingDeletion(ref, toUserId))
  }

  /**
   * Refuses a hand-over to an account whose deletion is scheduled: the account is about to leave,
   * and it would be left holding a workspace nobody can sign in to run.
   *
   * @param ref - The workspace.
   * @param toUserId - The member who would become an owner.
   * @throws {AuthException} `auth.validation` naming `userId`.
   */
  private async assertNotPendingDeletion(ref: WorkspaceRef, toUserId: string): Promise<void> {
    if (this.users === null) return
    const row = await pinned(this.users.findById({ id: toUserId, tenantId: ref.tenantId }))
    const due = row?.deletionScheduledAt
    if (due !== undefined && due !== null) {
      throw invalid('userId', 'userId cannot receive the ownership of this workspace')
    }
  }

  /**
   * Refuses, from the request alone, a hand-over that cannot succeed.
   *
   * Everything here is decided locally and spends nothing, so a caller can run it before a costly
   * step such as a password check: only an owner may hand ownership over, not to themselves, and
   * the role the giver keeps must be a workspace role other than the owner role.
   *
   * @param actor - The member handing ownership over, with the role they hold.
   * @param toUserId - The member who would become an owner.
   * @param demoteFromTo - The role the giver would take, or `null` to keep both as owners.
   * @throws {AuthException} `auth.insufficient_workspace_role` when the actor is not an owner,
   *   `auth.validation` for a hand-over to oneself or a role the giver cannot take.
   */
  assertMayTransfer(actor: WorkspaceActor, toUserId: string, demoteFromTo: string | null): void {
    const { hierarchy, ownerRole } = this.group.roles
    if (actor.role !== ownerRole) {
      throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_WORKSPACE_ROLE)
    }
    if (actor.userId === toUserId) throw invalid('userId', 'ownership cannot be handed to oneself')
    if (demoteFromTo !== null && (!hasOwn(hierarchy, demoteFromTo) || demoteFromTo === ownerRole)) {
      throw invalid(
        'demoteSelfTo',
        'demoteSelfTo must be a workspace role other than the owner role'
      )
    }
  }

  /**
   * Refuses a role the actor may not grant: the owner role may grant any role, every other role only
   * a role it includes and does not itself hold.
   *
   * @param actorRole - The role the actor holds.
   * @param role - The role to grant.
   * @throws {AuthException} `auth.validation` for a role outside the hierarchy,
   *   `auth.insufficient_workspace_role` when the actor may not grant it.
   */
  assertMayGrant(actorRole: string, role: string): void {
    if (!hasOwn(this.group.roles.hierarchy, role)) {
      throw invalid('role', 'role must be one of the workspace roles')
    }
    if (!this.outranks(actorRole, role)) {
      throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_WORKSPACE_ROLE)
    }
  }

  /**
   * Whether the actor's role stands above another role, so they may act on an invitation or a member
   * holding it. The same rule {@link assertMayGrant} applies, as an answer rather than a refusal.
   *
   * @param actorRole - The role the actor holds.
   * @param otherRole - The role acted on.
   */
  mayActOn(actorRole: string, otherRole: string): boolean {
    return this.outranks(actorRole, otherRole)
  }

  /**
   * Reads one member of a workspace.
   *
   * @param ref - The workspace.
   * @param userId - The member.
   * @returns The membership as it now stands.
   * @throws {AuthException} `auth.workspace_not_found` when the member does not exist.
   */
  async getMember(ref: WorkspaceRef, userId: string): Promise<AuthMembership> {
    const member = ownMembership(
      await pinned(this.memberships.find({ ...ref, userId })),
      ref,
      userId
    )
    if (member === null) throw new AuthException(AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND)
    return checked(member)
  }

  /** Reads an active member and refuses an actor who would act on a role above their own. */
  private async activeMember(
    ref: WorkspaceRef,
    userId: string,
    actor: WorkspaceActor
  ): Promise<AuthMembership> {
    const member = ownMembership(
      await pinned(this.memberships.find({ ...ref, userId })),
      ref,
      userId
    )
    if (member?.status !== 'active') throw new AuthException(AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND)
    if (!this.outranks(actor.role, member.role)) {
      throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_WORKSPACE_ROLE)
    }
    return checked(member)
  }

  /**
   * Whether an actor's role may act on another role: the owner role on any role, every other role
   * only on a role it includes and does not itself hold.
   */
  private outranks(actorRole: string, otherRole: string): boolean {
    // Decided after the lookup of the member, and the write that follows commits whatever this answers.
    assertRootIsStandard()
    const { hierarchy, ownerRole } = this.group.roles
    return (
      actorRole === ownerRole ||
      (actorRole !== otherRole && hasRole(actorRole, otherRole, hierarchy))
    )
  }

  /** Refuses with the first page of the workspaces the account alone owns, when there are any. */
  private async assertNoSoleOwned(tenantId: string, userId: string): Promise<void> {
    const { rows } = await pinned(this.soleOwnedBlocking(tenantId, userId))
    if (rows.length > 0) {
      throw new AuthException(AUTH_ERROR_CODES.LAST_OWNER, {
        workspaces: rows.slice(0, MAX_PAGE_SIZE)
      })
    }
  }

  /**
   * The workspaces that stop an account deletion: those the account alone owns, except the ones
   * pending deletion or deleted. Stops reading pages once one more than a full page of them is
   * known, or after {@link MAX_SOLE_OWNED_PAGES} pages, and refuses a cursor the store already
   * returned.
   *
   * @param tenantId - The account's tenant.
   * @param userId - The account.
   * @returns `rows`: at most one more than {@link MAX_PAGE_SIZE} workspaces, each with its id, name
   *   and status. More than {@link MAX_PAGE_SIZE} rows means the account owns more than a page
   *   lists: a caller that shows or reports them keeps the first page, and a caller that must know
   *   the whole set reads the extra row as "more exist". `complete` is `false` when the read ended
   *   with a page still to come, so `rows` may be missing workspaces the account alone owns.
   * @throws {AuthException} `auth.internal` when the store repeats a cursor.
   */
  async soleOwnedBlocking(tenantId: string, userId: string): Promise<SoleOwnedScan> {
    const blocking: Array<{ id: string; name: string; status: AuthWorkspace['status'] }> = []
    let cursor: string | undefined
    const seen = new Set<string>()
    for (let read = 0; read < MAX_SOLE_OWNED_PAGES; read += 1) {
      const page = await pinned(
        this.memberships.listSoleOwned({
          tenantId,
          userId,
          ownerRole: this.group.roles.ownerRole,
          ...(cursor === undefined ? {} : { cursor }),
          limit: MAX_PAGE_SIZE,
          excludeStatuses: ['pending_deletion']
        })
      )
      for (const workspace of page.items) {
        if (workspace.tenantId !== tenantId) continue
        if (workspace.status === 'pending_deletion' || workspace.status === 'deleted') continue
        blocking.push({ id: workspace.id, name: workspace.name, status: workspace.status })
      }
      cursor = page.nextCursor ?? undefined
      if (cursor === undefined || blocking.length > MAX_PAGE_SIZE) break
      // A store that answers a cursor it already gave would read the same page again, without end.
      if (seen.has(cursor)) throw new AuthException(AUTH_ERROR_CODES.INTERNAL)
      seen.add(cursor)
    }
    return checked({ rows: blocking.slice(0, MAX_PAGE_SIZE + 1), complete: cursor === undefined })
  }

  private async removeWith(
    ref: WorkspaceRef,
    userId: string,
    event: MemberRemovalEvent,
    context: HookContext,
    judged?: { expectedRole: string; actor: ActingMember }
  ): Promise<void> {
    const result = await pinned(
      this.memberships.remove({
        ...ref,
        userId,
        ...(judged ?? {}),
        ownerRole: this.group.roles.ownerRole,
        audit: event
      })
    )
    await pinned(this.settle(result, ref, [userId], () => this.events.emit(event, context)))
  }

  /**
   * Turns a guarded write's outcome into an error, or ends the affected members' cached access and
   * reports the change. A bump that fails throws to the caller, and the change it follows is still
   * reported, because it was written.
   */
  private async settle(
    result: MemberChangeResult,
    ref: WorkspaceRef,
    userIds: string[],
    report: () => void
  ): Promise<void> {
    if (result === 'not_found') throw new AuthException(AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND)
    if (result === 'last_owner') throw new AuthException(AUTH_ERROR_CODES.LAST_OWNER)
    if (result === 'actor_changed') {
      throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_WORKSPACE_ROLE)
    }
    await pinned(reportAfter(() => this.dropCachedAccess(ref, userIds), report))
  }

  /** Ends the cached access of each of these members, one at a time. */
  private async dropCachedAccess(ref: WorkspaceRef, userIds: string[]): Promise<void> {
    for (const userId of userIds) {
      await pinned(this.access.invalidateMembership({ ...ref, userId }))
    }
  }
}

/** The current instant as an ISO-8601 string, the form audit events carry. */
function now(): string {
  return new Date().toISOString()
}

/**
 * Builds the `400` for a bad field.
 *
 * @param field - The field name.
 * @param message - What is wrong.
 * @returns The exception to throw.
 */
function invalid(field: string, message: string): AuthException {
  return new AuthException(AUTH_ERROR_CODES.VALIDATION, [{ field, message }])
}
