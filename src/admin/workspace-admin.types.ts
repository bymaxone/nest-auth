/**
 * @fileoverview The shapes the workspace administration reads return.
 *
 * None of them has a field that holds an invitation token, its digest, an invitation key or a client address.
 *
 * @layer Admin
 */

import type { WorkspaceStatus } from '@bymax-one/nest-auth'

/** One owner of a workspace. A user whose row is gone keeps the id and has an empty name and address. */
export interface AdminWorkspaceOwner {
  userId: string
  /** Empty when the user no longer exists. */
  name: string
  /** The address in full, or empty when the user no longer exists. Do not log it. */
  email: string
}

/** One workspace as an operator sees it. */
export interface AdminWorkspaceSummary {
  id: string
  tenantId: string
  name: string
  status: WorkspaceStatus
  /** ISO 8601. */
  createdAt: string
  /** ISO 8601, or `null` unless the workspace is scheduled for deletion. */
  deletionScheduledAt: string | null
  /** Active members, whatever their role. */
  memberCount: number
  /** Up to 3 owners, oldest membership first. */
  owners: AdminWorkspaceOwner[]
  /** How many active members hold the owner role. */
  ownerCount: number
  /**
   * The size of the workspace's invitation index: an upper bound that may include an invitation that expired
   * until the next listing drops it. `null` when it was not counted: invitations are not mounted, the store
   * failed or the count took longer than `invitationCountTimeoutMs`. `0` means counted, and none.
   */
  pendingInvitationCount: number | null
}

/** The members of {@link AdminWorkspaceSummary} that name the workspace itself, with no directory read. */
type AdminWorkspaceFields = Pick<
  AdminWorkspaceSummary,
  'id' | 'tenantId' | 'name' | 'status' | 'createdAt' | 'deletionScheduledAt'
>

/** The members of {@link AdminWorkspaceSummary} that only the host's directory (`IWorkspaceRepository.list`) can answer. */
type AdminWorkspaceDirectoryFields = Partial<
  Pick<AdminWorkspaceSummary, 'memberCount' | 'owners' | 'ownerCount' | 'pendingInvitationCount'>
>

/**
 * What `suspendWorkspace`, `reactivateWorkspace` and `restoreWorkspace` return: the workspace as it stands
 * after the change.
 *
 * The workspace fields are always present. `memberCount`, `owners`, `ownerCount` and `pendingInvitationCount`
 * are present, with the values {@link AdminWorkspaceSummary} has, when the host's repository implements `list`;
 * without it they are **absent**, never `null`, `0` or `[]`: absent means this host has no directory.
 * `getWorkspace` still answers `501 auth.feature_not_configured` there.
 */
export type AdminWorkspaceChange = AdminWorkspaceFields & AdminWorkspaceDirectoryFields

/** One page of workspaces. */
export interface AdminWorkspacePage {
  items: AdminWorkspaceSummary[]
  /** Pass it back as `cursor`; `null` on the last page. */
  nextCursor: string | null
}

/** The workspaces of a tenant by state. Every state is present, with `0` where none. */
export interface AdminWorkspaceCounts {
  total: number
  byStatus: Record<WorkspaceStatus, number>
}

/** The workspaces of every tenant by state, and how many tenants hold any. */
export interface AdminWorkspaceCountsAcrossTenants extends AdminWorkspaceCounts {
  tenants: number
}

/** What the workspace administration is configured to do, and every bound it enforces. Holds no secret. */
export interface AdminWorkspaceConfig {
  /** Both `list` and `count` are implemented by the host's workspace repository. */
  isDirectoryConfigured: boolean
  maxPageSize: number
  defaultPageSize: number
  /** The days a workspace scheduled for deletion keeps its data. */
  deletionGraceDays: number
  /** Every state a workspace can be in, and so every value `statuses` accepts. */
  statuses: WorkspaceStatus[]
  /** The longest `query`, in characters. */
  maxQueryLength: number
  /** The most tenants `tenantIds` may name. */
  maxTenantIds: number
  /** The most owners a summary lists. */
  maxOwnersPerRow: number
  /** The longest the invitation count of one row may take before it reads `null`. */
  invitationCountTimeoutMs: number
  /** Which optional repository methods the host implemented. */
  capabilities: {
    list: boolean
    count: boolean
    listAcrossTenants: boolean
    countAcrossTenants: boolean
    /** Invitations are mounted, so `pendingInvitationCount` can be counted. */
    invitations: boolean
  }
}
