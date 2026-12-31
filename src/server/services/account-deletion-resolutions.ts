/**
 * @fileoverview Resolving the workspaces an account solely owns while it is deleted: the body's own
 * consistency, the judgement of one entry, the plan for the whole body, and the `409` that names
 * the workspaces left unresolved.
 *
 * @layer Service
 */

import type {
  BlockingWorkspace,
  WorkspaceResolution
} from '../../shared/types/account-deletion.types'
import type { ResolvedWorkspaceOptions } from '../config/workspace-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { HookContext } from '../interfaces/auth-hooks.interface'
import type { DashboardJwtPayload } from '../interfaces/jwt-payload.interface'
import { checked, pinned } from '../utils/settle'
import { acceptsWorkspaceRole } from '../utils/workspace-access-decision'
import { NOTHING, type ResolutionPlan } from './account-deletion-support'
import { MAX_PAGE_SIZE, type MembershipService } from './membership.service'
import type { WorkspaceService } from './workspace.service'

/** What judging one entry needs: the services that will perform it and who performs it. */
export interface EntryJudgment {
  memberships: MembershipService
  group: ResolvedWorkspaceOptions
  tenantId: string
  actor: { userId: string; role: string }
}

/**
 * Judges one entry against what its write will need, so a refusal comes before any write.
 *
 * @throws {AuthException} The refusal the write would have met: an invalid transfer target, a
 *   delete the role may not perform, or a workspace that is not active.
 */
export async function judgeEntry(
  entry: WorkspaceResolution,
  status: string | undefined,
  { memberships, group, tenantId, actor }: EntryJudgment
): Promise<void> {
  if (entry.action === 'transfer') {
    const ref = { tenantId, workspaceId: entry.workspaceId }
    // `assertResolutionsConsistent` refused a transfer without a receiver before this ran.
    const toUserId = entry.toUserId as string
    memberships.assertMayTransfer(actor, toUserId, null)
    await pinned(memberships.assertTransferTarget(ref, toUserId))
    return
  }
  if (!acceptsWorkspaceRole(group.permissions.deleteWorkspace, actor.role, group.roles.hierarchy)) {
    throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_WORKSPACE_ROLE)
  }
  // Only an active workspace can be scheduled; refusing here keeps the write from failing
  // part-way through the entries.
  if (status !== 'active') throw new AuthException(AUTH_ERROR_CODES.WORKSPACE_SUSPENDED)
}

/** The `409` for workspaces the account would leave without an owner. */
export function lastOwner(workspaces: BlockingWorkspace[], more: boolean): AuthException {
  return new AuthException(AUTH_ERROR_CODES.LAST_OWNER, { workspaces, ...(more && { more }) })
}

/**
 * Refuses, from the body alone, a list that contradicts itself: a workspace named twice, a transfer
 * with no receiver or to the caller, a delete that names a receiver. Spends nothing, so it runs
 * before the password is checked.
 */
export function assertResolutionsConsistent(
  callerId: string,
  resolutions: readonly WorkspaceResolution[] | undefined
): void {
  const seen = new Set<string>()
  const problems: Array<{ field: string; message: string }> = []
  resolutions?.forEach((entry, index) => {
    const at = `workspaces.${index}`
    // A JSON `null` passes `@IsOptional()`; as a receiver it means none was given.
    const receiver = entry.toUserId ?? undefined
    if (seen.has(entry.workspaceId)) {
      problems.push({ field: `${at}.workspaceId`, message: 'workspaceId is named more than once' })
    }
    seen.add(entry.workspaceId)
    if (entry.action === 'delete' && receiver !== undefined) {
      problems.push({ field: `${at}.toUserId`, message: 'toUserId applies to a transfer only' })
    }
    if (entry.action === 'transfer' && receiver === undefined) {
      problems.push({ field: `${at}.toUserId`, message: 'toUserId is required for a transfer' })
    }
    if (entry.action === 'transfer' && receiver === callerId) {
      problems.push({ field: `${at}.toUserId`, message: 'ownership cannot be handed to oneself' })
    }
  })
  if (problems.length > 0) throw new AuthException(AUTH_ERROR_CODES.VALIDATION, problems)
}

/** The services a resolution plan reads and writes through; `group` is absent when workspaces are off. */
export interface ResolutionParts {
  group: ResolvedWorkspaceOptions | undefined
  memberships: MembershipService | undefined
  workspaces: WorkspaceService | undefined
}

/**
 * Judges every named workspace and refuses the unnamed ones, writing nothing.
 *
 * @returns The step that carries out the entries that still apply (those naming a workspace the
 *   account solely owns now), as the caller, and the ids of those entries. A transfer keeps the
 *   caller a co-owner, so a later failure leaves the workspace owned and a retry completes. Nothing
 *   to carry out is a step that does nothing.
 */
export async function planResolutions(
  { group, memberships, workspaces }: ResolutionParts,
  caller: Pick<DashboardJwtPayload, 'sub' | 'tenantId'>,
  resolutions: readonly WorkspaceResolution[] | undefined
): Promise<ResolutionPlan> {
  // The three are registered together: without the workspaces an account owns none to resolve.
  if (group === undefined || memberships === undefined || workspaces === undefined) {
    return checked({ apply: checked(NOTHING), applied: new Set() })
  }
  // A JSON `null` passes `@IsOptional()` and reaches here as no list at all.
  const entries = resolutions ?? []
  if (entries.length === 0) return checked({ apply: checked(NOTHING), applied: new Set() })
  const { rows: blocking, complete } = await pinned(
    memberships.soleOwnedBlocking(caller.tenantId, caller.sub)
  )
  const named = new Set(entries.map((entry) => entry.workspaceId))
  const unnamed = blocking.filter((workspace) => !named.has(workspace.id))
  // A read that holds more than one page of them, or that ended before the store's last page,
  // cannot say which of the rest are named, so nothing is applied: the entries would be judged
  // against a set that is known to be incomplete.
  const more = blocking.length > MAX_PAGE_SIZE || !complete
  if (unnamed.length > 0 || more) {
    throw lastOwner(unnamed.slice(0, MAX_PAGE_SIZE), more)
  }

  const owning = new Map(blocking.map((workspace) => [workspace.id, workspace.status]))
  const applicable = entries.filter((entry) => owning.has(entry.workspaceId))
  const actor = { userId: caller.sub, role: group.roles.ownerRole }
  for (const entry of applicable) {
    const status = owning.get(entry.workspaceId)
    await pinned(
      judgeEntry(entry, status, { memberships, group, tenantId: caller.tenantId, actor })
    )
  }
  const apply = checked(async (context: HookContext) => {
    for (const entry of applicable) {
      const ref = { tenantId: caller.tenantId, workspaceId: entry.workspaceId }
      if (entry.action === 'transfer') {
        await pinned(
          memberships.transferOwnership(ref, actor, entry.toUserId as string, null, context)
        )
      } else {
        await pinned(workspaces.scheduleDeletion(ref, actor, context))
      }
    }
  })
  return checked({ apply, applied: new Set(applicable.map((entry) => entry.workspaceId)) })
}
