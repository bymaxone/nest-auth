/**
 * @fileoverview The optional read side of `IWorkspaceRepository`: an operator's view of every workspace of
 * a tenant, with its owners and its size. The library never calls these methods from a member's route.
 *
 * @layer Server
 */

import type { MembershipPage } from './membership-repository.interface'
import type { AuthWorkspace, WorkspaceStatus } from './workspace-repository.interface'

/** Input to {@link IWorkspaceRepository.list}. */
export interface ListWorkspacesParams {
  /** The tenant whose workspaces are listed. A row of another tenant is never returned. */
  tenantId: string
  /** Case-insensitive substring over the name, 1 to 128 characters. */
  query?: string
  /** Only workspaces in one of these states. */
  statuses?: readonly WorkspaceStatus[]
  /**
   * Only the workspace with this id, so one row is read with its member count and owners. The library sets
   * it for `getWorkspace`; the page then holds the row or nothing.
   */
  workspaceId?: string
  /** The role that counts as owner. Set by the library from its configuration, never by a caller. */
  ownerRole: string
  /** The `nextCursor` of the previous page. */
  cursor?: string
  /** 1 to 100. */
  limit: number
}

/** Input to {@link IWorkspaceRepository.listAcrossTenants}: every tenant, or only the named ones. */
export type ListWorkspacesAcrossTenantsParams = Omit<
  ListWorkspacesParams,
  'tenantId' | 'workspaceId'
> & {
  /** Only these tenants, at most 50. Absent means every tenant. */
  tenantIds?: readonly string[]
}

/** Input to {@link IWorkspaceRepository.count}. */
export interface CountWorkspacesParams {
  /** The tenant whose workspaces are counted. */
  tenantId: string
}

/** One workspace with what an operator needs to judge it. */
export interface WorkspaceDirectoryRow {
  /** The workspace itself. */
  workspace: AuthWorkspace
  /** Active members, whatever their role. */
  memberCount: number
  /** Up to 3 owners, oldest membership first; `ownerCount` says how many there are. */
  ownerUserIds: string[]
  /** How many active members hold the owner role. */
  ownerCount: number
}

/** The workspaces of a tenant by state. Every state is present, with `0` where none. */
export interface WorkspaceCounts {
  /** Every workspace, whatever its state. */
  total: number
  /** Workspaces by state. */
  byStatus: Record<WorkspaceStatus, number>
}

/** One page of {@link IWorkspaceRepository.list}. */
export type WorkspaceDirectoryPage = MembershipPage<WorkspaceDirectoryRow>
