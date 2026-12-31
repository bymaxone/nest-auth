/**
 * @fileoverview The workspace lifecycle: create, rename, schedule and finalize deletion, restore,
 * switch and read the caller's access.
 *
 * @layer Service
 */

import { Inject, Injectable } from '@nestjs/common'

import {
  GUARDED_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_OPTIONS,
  GUARDED_WORKSPACE_REPOSITORY
} from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import type { ResolvedWorkspaceOptions } from '../config/workspace-options'
import { randomUUID } from '../crypto/captured-crypto'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { ActingMember, WorkspaceActor } from '../interfaces/acting-member.interface'
import type { HookContext, IAuthHooks } from '../interfaces/auth-hooks.interface'
import type { IMembershipRepository } from '../interfaces/membership-repository.interface'
import type { SafeAuthUser } from '../interfaces/user-repository.interface'
import type {
  AuthWorkspace,
  IWorkspaceRepository,
  UpdateWorkspaceStatusResult,
  WorkspaceRef
} from '../interfaces/workspace-repository.interface'
import { AuthHooksRef } from '../utils/auth-hooks-ref'
import { checked, pinned, PinnedAll } from '../utils/settle'
import { reportAfter } from '../utils/settle-writes'
import { normalizeWorkspaceName } from '../utils/workspace-name'
import { WorkspaceAccessService } from './workspace-access.service'
import type { ResolvedWorkspaceMember } from './workspace-access.service'
import { WorkspaceEventsService } from './workspace-events.service'

const DAY_MS = 86_400_000

/** What scheduling a deletion produced. */
export interface ScheduledDeletion {
  /** `deleted` when the grace period is `0` and the workspace was finalized at once. */
  status: 'pending_deletion' | 'deleted'
  /** When the deletion becomes final, or `null` when it already is. */
  deletionScheduledAt: Date | null
}

/** Why {@link WorkspaceService.finalizeDeletion} did not finalize. */
export type FinalizeResult = 'deleted' | 'not_found' | 'not_pending' | 'not_due'

/**
 * A status change an operator decided, on the plane they signed in on.
 *
 * `suspend` moves an `active` workspace to `suspended`, `reactivate` a `suspended` one to `active`,
 * and `restore` a `pending_deletion` one to `active`. The service derives the statuses and the audit
 * event from the action, so no caller pairs one action with another's event. The restore carries the
 * schedule instant read just before, so a finalizer that ran in between wins.
 */
export type OperatorWorkspaceChange = {
  /** The workspace. */
  ref: WorkspaceRef
  /** The operator: their plane and their id on it. Never a member of the workspace by that fact. */
  actor: { plane: 'dashboard' | 'platform'; id: string }
} & (
  | {
      action: 'suspend'
      /** Why, when the operator said; kept in the audit trail and shown to no member. */
      reason?: string
    }
  | { action: 'reactivate' }
  | { action: 'restore'; expectedDeletionScheduledAt: Date | null }
)

/** A workspace and the caller's role in it. */
export interface WorkspaceAccessView {
  workspace: AuthWorkspace
  role: string
}

/**
 * Owns the life of a workspace.
 *
 * Every change is written by the repository together with its audit event, in one transaction. The
 * service then ends the access the change affects by bumping the cache version, and only after that
 * hands the event to the host's hook, so a failed bump surfaces as an error and a change is never
 * reported as done while stale access could still be served.
 *
 * The writes a member's role authorized (rename, scheduling a deletion, restore) hand the repository
 * the role the guard resolved for the actor, and the repository checks it in the write's own
 * transaction; an actor demoted between the guard and the write is answered
 * `auth.insufficient_workspace_role` and nothing changes. The writes no role authorized are creation
 * (any identity may create its own workspace), finalizing a deletion (a host job) and switching (it
 * records a preference, and a stale pointer is harmless because the guard re-checks membership on
 * every request).
 */
@PinnedAll()
@Injectable()
export class WorkspaceService {
  private readonly group: ResolvedWorkspaceOptions

  constructor(
    @Inject(GUARDED_WORKSPACE_REPOSITORY) private readonly workspaces: IWorkspaceRepository,
    @Inject(GUARDED_MEMBERSHIP_REPOSITORY) private readonly memberships: IMembershipRepository,
    @Inject(WorkspaceAccessService) private readonly access: WorkspaceAccessService,
    @Inject(WorkspaceEventsService) private readonly events: WorkspaceEventsService,
    @Inject(AuthHooksRef) private readonly hooksRef: AuthHooksRef,
    @Inject(BYMAX_AUTH_OPTIONS) options: ResolvedOptions
  ) {
    if (options.workspaces === undefined) {
      throw new Error('[BymaxAuthModule] WorkspaceService needs workspaces.enabled.')
    }
    this.group = options.workspaces
  }

  /** The host's hooks, read from the module's binding when a hook is needed. */
  private get hooks(): IAuthHooks {
    return this.hooksRef.require()
  }

  /**
   * Creates a workspace owned by the caller.
   *
   * Checks, in order, `workspaces.allowCreate`, the per-user limit and `beforeWorkspaceCreate`,
   * then writes the workspace and the owner membership atomically. The limit check here is
   * advisory under concurrency; the repository receives the limit and may enforce it exactly.
   *
   * @param user - The identity creating it; the workspace lives in its tenant.
   * @param data - The requested name.
   * @param context - Request metadata for the hooks.
   * @returns The created workspace.
   * @throws {AuthException} `auth.validation` for a bad name, `auth.forbidden` when creation is
   *   not allowed, `auth.workspace_limit_reached` at the limit.
   */
  async create(
    user: SafeAuthUser,
    data: { name: unknown },
    context: HookContext
  ): Promise<AuthWorkspace> {
    const name = normalizeWorkspaceName(data.name)
    await pinned(this.assertMayCreate(user, name, context))

    const ref = { tenantId: user.tenantId, workspaceId: randomUUID() }
    const event = { type: 'workspace.created' as const, ...ref, actorUserId: user.id, at: now() }
    const created = await pinned(
      this.workspaces.createWithOwner({
        ...ref,
        name,
        ownerUserId: user.id,
        ownerRole: this.group.roles.ownerRole,
        maxWorkspacesPerUser: this.group.maxWorkspacesPerUser,
        audit: event
      })
    )
    if (created.status === 'limit_reached') {
      throw new AuthException(AUTH_ERROR_CODES.WORKSPACE_LIMIT_REACHED)
    }
    this.events.emit(event, context)
    return checked(created.workspace)
  }

  /**
   * Renames a workspace.
   *
   * @param ref - The workspace.
   * @param rawName - The new name.
   * @param actor - Who renames it, with the role the guard resolved for them; the repository checks
   *   in the write's own transaction that they still hold it.
   * @param context - Request metadata for the hook.
   * @throws {AuthException} `auth.validation` for a bad name, `auth.workspace_not_found` when the
   *   workspace does not exist, `auth.insufficient_workspace_role` when the actor's role changed.
   */
  async rename(
    ref: WorkspaceRef,
    rawName: unknown,
    actor: WorkspaceActor,
    context: HookContext
  ): Promise<void> {
    const name = normalizeWorkspaceName(rawName)
    const event = {
      type: 'workspace.renamed' as const,
      ...ref,
      actorUserId: actor.userId,
      at: now()
    }
    const result = await pinned(
      this.workspaces.rename({
        ...ref,
        name,
        actor: judged(actor),
        audit: event
      })
    )
    if (result === 'not_found') throw new AuthException(AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND)
    if (result === 'actor_changed') {
      throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_WORKSPACE_ROLE)
    }
    this.events.emit(event, context)
  }

  /**
   * Schedules a workspace for deletion, ending every member's access at once.
   *
   * With `workspaces.deletionGraceDays` of `0` the workspace is deleted immediately instead.
   *
   * @param ref - The workspace.
   * @param actor - Who deletes it, with the role the guard resolved for them.
   * @param context - Request metadata for the hook.
   * @returns The resulting status and when the deletion becomes final.
   * @throws {AuthException} `auth.workspace_not_found`, or `auth.workspace_pending_deletion` when
   *   it was already scheduled.
   */
  async scheduleDeletion(
    ref: WorkspaceRef,
    actor: WorkspaceActor,
    context: HookContext
  ): Promise<ScheduledDeletion> {
    const days = this.group.deletionGraceDays
    const at = now()
    const immediate = days === 0
    const scheduledAt = immediate ? null : new Date(Date.parse(at) + days * DAY_MS)
    const event = immediate
      ? ({ type: 'workspace.deleted', ...ref, actorUserId: actor.userId, at } as const)
      : ({ type: 'workspace.deletion_scheduled', ...ref, actorUserId: actor.userId, at } as const)

    const result = await pinned(
      this.workspaces.updateStatus({
        ...ref,
        status: immediate ? 'deleted' : 'pending_deletion',
        expectedStatus: 'active',
        deletionScheduledAt: scheduledAt,
        actor: judged(actor),
        audit: event
      })
    )
    await pinned(this.settle(result, ref, () => this.events.emit(event, context)))
    return checked({
      status: immediate ? 'deleted' : 'pending_deletion',
      deletionScheduledAt: scheduledAt
    })
  }

  /**
   * Undoes a scheduled deletion while the grace period has not elapsed. On the restore route only an owner
   * of the workspace reaches it, and the owner role must hold `deleteWorkspace`.
   *
   * @param ref - The workspace.
   * @param actor - Who restores it, with the role the guard resolved for them.
   * @param context - Request metadata for the hook.
   * @throws {AuthException} `auth.workspace_not_found` when the workspace is not pending deletion
   *   or its grace period is over.
   */
  async restore(ref: WorkspaceRef, actor: WorkspaceActor, context: HookContext): Promise<void> {
    const workspace = await pinned(this.workspaces.findById(ref))
    const due = workspace?.deletionScheduledAt
    if (workspace?.status !== 'pending_deletion' || (due != null && due.getTime() <= Date.now())) {
      throw new AuthException(AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND)
    }
    const event = {
      type: 'workspace.restored' as const,
      ...ref,
      actorUserId: actor.userId,
      at: now()
    }
    const result = await pinned(
      this.workspaces.updateStatus({
        ...ref,
        status: 'active',
        expectedStatus: 'pending_deletion',
        deletionScheduledAt: null,
        actor: judged(actor),
        audit: event
      })
    )
    await pinned(this.settle(result, ref, () => this.events.emit(event, context)))
  }

  /**
   * Writes a status change an operator decided: persists its audit event in the same write, ends
   * every member's cached access and reports the event.
   *
   * It authorizes nothing. The caller has already checked who may do this, the tenant and the status
   * the action starts from. A refused write is answered, not thrown, so the caller can read the
   * workspace again and decide whether the change already holds.
   *
   * @param change - The action, the workspace and the operator.
   * @param context - Request metadata for the hook.
   * @returns `applied`, or `status_conflict` when the stored status was not the one the action
   *   starts from: nothing was written, nothing reported.
   * @throws {AuthException} `auth.workspace_not_found` when the workspace is gone; or the error of
   *   the cache bump after a write that went through, in which case the event is still reported and
   *   the workspace already holds the new status, so this method cannot write it again:
   *   `WorkspaceAccessService.invalidateWorkspace` repairs the cache.
   */
  async changeStatusForOperator(
    change: OperatorWorkspaceChange,
    context: HookContext
  ): Promise<'applied' | 'status_conflict'> {
    const { ref, actor } = change
    const base = {
      ...ref,
      actorUserId: null,
      actorPlane: actor.plane,
      actorId: actor.id,
      at: now()
    }
    const [status, expectedStatus, audit] =
      change.action === 'suspend'
        ? ([
            'suspended',
            'active',
            {
              type: 'workspace.suspended',
              ...base,
              ...(change.reason === undefined ? {} : { reason: change.reason })
            }
          ] as const)
        : change.action === 'reactivate'
          ? (['active', 'suspended', { type: 'workspace.reactivated', ...base }] as const)
          : (['active', 'pending_deletion', { type: 'workspace.restored', ...base }] as const)
    const result = await pinned(
      this.workspaces.updateStatus({
        ...ref,
        status,
        expectedStatus,
        ...(change.action === 'restore'
          ? { expectedDeletionScheduledAt: change.expectedDeletionScheduledAt }
          : {}),
        deletionScheduledAt: null,
        audit
      })
    )
    if (result === 'status_conflict') return 'status_conflict'
    await pinned(this.settle(result, ref, () => this.events.emit(audit, context)))
    return 'applied'
  }

  /**
   * Marks a workspace deleted once its grace period is over. A host job calls it; purging the
   * workspace's data is the host's work.
   *
   * @param ref - The workspace.
   * @param context - Request metadata for the hook; the job has none, so a minimal one is used.
   * @returns `deleted`, or why nothing changed.
   */
  async finalizeDeletion(ref: WorkspaceRef, context?: HookContext): Promise<FinalizeResult> {
    const workspace = await pinned(this.workspaces.findById(ref))
    if (workspace === null) return 'not_found'
    const refusal = finalizeRefusal(workspace)
    if (refusal !== null) return refusal
    const event = { type: 'workspace.deleted' as const, ...ref, actorUserId: null, at: now() }
    const result = await pinned(
      this.workspaces.updateStatus({
        ...ref,
        status: 'deleted',
        expectedStatus: 'pending_deletion',
        expectedDeletionScheduledAt: workspace.deletionScheduledAt,
        deletionScheduledAt: null,
        audit: event
      })
    )
    if (result === 'status_conflict') {
      // The workspace changed after this job read it, so nothing was written. Answer from what it
      // is now; one that is still due is left for the next run.
      const current = await pinned(this.workspaces.findById(ref))
      return current === null ? 'not_found' : (finalizeRefusal(current) ?? 'not_due')
    }
    await pinned(
      this.settle(result, ref, () =>
        this.events.emit(event, context ?? systemContext(ref.tenantId))
      )
    )
    return 'deleted'
  }

  /**
   * Records the workspace a member switched to and reports the switch.
   *
   * Nothing about the session changes: the token carries no workspace.
   *
   * @param ref - The workspace.
   * @param userId - The member.
   * @param context - Request metadata for the hook.
   * @returns The member's access.
   * @throws {AuthException} `auth.workspace_not_found` when the caller is not an active member.
   */
  async switchTo(
    ref: WorkspaceRef,
    userId: string,
    context: HookContext
  ): Promise<ResolvedWorkspaceMember> {
    const member = await pinned(this.access.resolveMembership({ ...ref, userId }))
    if (member === null) throw new AuthException(AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND)
    await pinned(
      this.memberships.setLastActiveWorkspaceId?.({
        tenantId: ref.tenantId,
        userId,
        workspaceId: ref.workspaceId
      })
    )
    this.events.emit(
      { type: 'workspace.switched', ...ref, actorUserId: userId, userId, at: now() },
      context
    )
    return checked(member)
  }

  /**
   * Reads a workspace and the caller's role in it.
   *
   * @param ref - The workspace.
   * @param userId - The caller.
   * @returns The workspace and the caller's role.
   * @throws {AuthException} `auth.workspace_not_found` when the caller is not an active member.
   */
  async getAccess(ref: WorkspaceRef, userId: string): Promise<WorkspaceAccessView> {
    const member = await pinned(this.access.resolveMembership({ ...ref, userId }))
    const workspace = member === null ? null : await pinned(this.workspaces.findById(ref))
    if (member === null || workspace === null) {
      throw new AuthException(AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND)
    }
    return checked({ workspace, role: member.role })
  }

  /**
   * Reads a workspace and the caller's role in it, with the workspace's active member count.
   *
   * @param ref - The workspace.
   * @param userId - The caller.
   * @returns The view, and the count, `null` when the host's repository does not count.
   * @throws {AuthException} `auth.workspace_not_found` when the caller is not an active member.
   */
  async getAccessCounted(
    ref: WorkspaceRef,
    userId: string
  ): Promise<{ view: WorkspaceAccessView; memberCount: number | null }> {
    const view = await this.getAccess(ref, userId)
    const counted = await pinned(this.memberships.countForWorkspace?.(ref))
    return checked({ view, memberCount: counted ?? null })
  }

  private async assertMayCreate(
    user: SafeAuthUser,
    name: string,
    context: HookContext
  ): Promise<void> {
    const { allowCreate, maxWorkspacesPerUser } = this.group
    const allowed =
      typeof allowCreate === 'function' ? await pinned(allowCreate(user)) : allowCreate
    if (!allowed) throw new AuthException(AUTH_ERROR_CODES.FORBIDDEN)

    if (maxWorkspacesPerUser > 0) {
      const owned = await pinned(
        this.memberships.countOwned({
          tenantId: user.tenantId,
          userId: user.id,
          ownerRole: this.group.roles.ownerRole
        })
      )
      if (owned >= maxWorkspacesPerUser) {
        throw new AuthException(AUTH_ERROR_CODES.WORKSPACE_LIMIT_REACHED)
      }
    }

    const verdict = await pinned(this.hooks.beforeWorkspaceCreate?.(user, { name }, context))
    if (verdict !== undefined && !verdict.allowed) {
      throw new AuthException(AUTH_ERROR_CODES.FORBIDDEN, [
        { field: 'name', message: verdict.reason ?? 'Workspace creation was refused' }
      ])
    }
  }

  /**
   * Turns a status write's outcome into an error, or ends every member's access to the workspace
   * and reports the change.
   *
   * A refused write throws and reports nothing; a successful one bumps the workspace version so no
   * cached answer outlives the change. A bump that fails throws too, and the change is still
   * reported, because it was written.
   */
  private async settle(
    result: UpdateWorkspaceStatusResult,
    ref: WorkspaceRef,
    report: () => void
  ): Promise<void> {
    if (result === 'not_found') throw new AuthException(AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND)
    if (result === 'actor_changed') {
      throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_WORKSPACE_ROLE)
    }
    if (result === 'status_conflict') {
      const current = await pinned(this.workspaces.findById(ref))
      throw new AuthException(
        current?.status === 'pending_deletion'
          ? AUTH_ERROR_CODES.WORKSPACE_PENDING_DELETION
          : current?.status === 'suspended'
            ? AUTH_ERROR_CODES.WORKSPACE_STATUS_CONFLICT
            : AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND
      )
    }
    await pinned(reportAfter(() => this.access.invalidateWorkspace(ref), report))
  }
}

/**
 * The acting member as the repository checks it: the role the guard resolved is the role the write
 * was judged against.
 *
 * @param actor - The actor and the role they held when the action was judged.
 * @returns The same pair in the form the ports take.
 */
function judged(actor: WorkspaceActor): ActingMember {
  return { userId: actor.userId, expectedRole: actor.role }
}

/** The current instant as an ISO-8601 string, the form audit events carry. */
function now(): string {
  return new Date().toISOString()
}

/**
 * A hook context for a change no request made, such as a scheduled purge.
 *
 * @param tenantId - The tenant the workspace lives in.
 * @returns A context with no address, agent or headers.
 */
function systemContext(tenantId: string): HookContext {
  return { plane: 'dashboard', tenantId, ip: '', userAgent: '', sanitizedHeaders: {} }
}

/**
 * Why a workspace cannot be finalized now.
 *
 * @param workspace - The workspace as read.
 * @returns The refusal, or `null` when its grace period is over and it may be finalized.
 */
function finalizeRefusal(workspace: AuthWorkspace): FinalizeResult | null {
  if (workspace.status !== 'pending_deletion') return 'not_pending'
  const due = workspace.deletionScheduledAt
  return due !== null && due.getTime() > Date.now() ? 'not_due' : null
}
