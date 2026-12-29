/**
 * @fileoverview The pure parts of resolving the workspaces an account solely owns while it is
 * deleted: the body's own consistency, the judgement of one entry, and the `409` that names the
 * workspaces left unresolved.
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
import { pinned } from '../utils/settle'
import { acceptsWorkspaceRole } from '../utils/workspace-access-decision'
import type { MembershipService } from './membership.service'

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
