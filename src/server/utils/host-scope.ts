/**
 * @fileoverview Keeps a repository's answer inside the scope of the request.
 *
 * A host repository is trusted to scope its reads, but a query with a missing `WHERE` clause returns another
 * tenant's rows, and the library would then show them. These helpers drop such a row, silently and without
 * logging it (it is host data), so a row outside the request is treated as absent.
 *
 * @layer Utility
 */

import type { AuthMembership } from '../interfaces/membership-repository.interface'
import type { WorkspaceRef } from '../interfaces/workspace-repository.interface'

/** Whether a row names the tenant and the workspace of the request. */
export function inWorkspace(row: WorkspaceRef, ref: WorkspaceRef): boolean {
  return row.tenantId === ref.tenantId && row.workspaceId === ref.workspaceId
}

/**
 * The membership a `find` returned when it is the one that was asked for, otherwise `null`.
 *
 * @param row - What the repository returned.
 * @param ref - The workspace asked for.
 * @param userId - The member asked for.
 */
export function ownMembership<T extends AuthMembership>(
  row: T | null,
  ref: WorkspaceRef,
  userId: string
): T | null {
  return row !== null && inWorkspace(row, ref) && row.userId === userId ? row : null
}
