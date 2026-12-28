/**
 * Workspace shapes as the server answers them, for the client, React and Next.js entry points.
 *
 * Each type mirrors a view the server builds, key for key; a spec on the server side compares them,
 * so a field added on one side only is a red test and not a runtime surprise. A role is a plain
 * string: the hierarchy that gives roles their meaning is the host's configuration and is not
 * shipped to the browser.
 */

/** The lifecycle state of a workspace. */
export type WorkspaceStatusClient = 'active' | 'pending_deletion' | 'suspended' | 'deleted'

/** The state of one membership. */
export type MembershipStatusClient = 'active' | 'suspended'

/** A workspace. */
export interface WorkspaceClient {
  id: string
  name: string
  status: WorkspaceStatusClient
  /** ISO-8601 instant. */
  createdAt: string
  /** When a scheduled deletion becomes final, `null` when none is scheduled. */
  deletionScheduledAt: string | null
  /**
   * How many active members the workspace has, `null` when the host's repository does not count.
   * Present on the access view, and on the list only when it was asked for with `include`.
   */
  memberCount?: number | null
}

/** A workspace and the caller's role in it. */
export interface WorkspaceAccessClient {
  workspace: WorkspaceClient
  role: string
}

/** One page of the caller's own workspaces. */
export interface WorkspaceListResult {
  items: WorkspaceAccessClient[]
  /** The cursor of the next page, `null` on the last one. */
  nextCursor: string | null
  /** The workspace the caller last switched to, `null` when none. */
  lastActiveWorkspaceId: string | null
}

/** A member of a workspace. */
export interface WorkspaceMemberClient {
  userId: string
  role: string
  status: MembershipStatusClient
  invitedByUserId: string | null
  /** ISO-8601 instant. */
  createdAt: string
}

/** A member as the member list answers it: the row and who the member is. */
export interface WorkspaceMemberListItem extends WorkspaceMemberClient {
  /** The member's display name; empty when the account no longer exists. */
  name: string
  /** The member's address, `null` when the reader may not see it or the account no longer exists. */
  email: string | null
}

/** One page of a workspace's members. */
export interface WorkspaceMemberPage {
  items: WorkspaceMemberListItem[]
  nextCursor: string | null
}

/** A pending invitation to a workspace. */
export interface WorkspaceInvitationClient {
  email: string
  role: string
  inviterUserId: string
  /** ISO-8601 instant. */
  createdAt: string
  /** ISO-8601 instant. */
  expiresAt: string
  resendCount: number
}

/** One page of a workspace's pending invitations. */
export interface WorkspaceInvitationPage {
  items: WorkspaceInvitationClient[]
  nextCursor: string | null
}

interface InvitationPreviewBase {
  workspaceName: string
  role: string
  /** The invited address with its local part masked. */
  maskedEmail: string
  /** Whether the invited address already has an account, so the page offers sign-in or sign-up. */
  accountExists: boolean
}

/** What a member invitation is for. */
export interface MemberInvitationPreviewClient extends InvitationPreviewBase {
  kind: 'member'
  inviterName: string
}

/** What the invitation that creates a workspace's first owner is for. */
export interface BootstrapInvitationPreviewClient extends InvitationPreviewBase {
  kind: 'bootstrap'
}

/** What an invitation token is for, without signing in. */
export type WorkspaceInvitationPreview =
  MemberInvitationPreviewClient | BootstrapInvitationPreviewClient

/** Where an accepted invitation put the caller. */
export interface AcceptedWorkspaceInvitation {
  workspaceId: string
  role: string
}

/** The page parameters of a list. */
export interface WorkspacePageParams {
  cursor?: string
  /** A whole number from 1 to 100; the server answers 400 for a value outside that range. */
  limit?: number
}

/** The parameters of the caller's own workspace list. */
export interface WorkspaceListParams extends WorkspacePageParams {
  /** Set to `memberCount` to add the member count to each workspace; one count per row. */
  include?: 'memberCount'
}

/**
 * The event types a workspace's audit trail can hold.
 *
 * `access.denied` and `workspace.switched` are not here: they are hook-only and never reach a
 * trail, so a filter naming either could only match nothing.
 */
export type WorkspaceAuditType =
  | 'workspace.created'
  | 'workspace.renamed'
  | 'workspace.deletion_scheduled'
  | 'workspace.restored'
  | 'workspace.deleted'
  | 'workspace.suspended'
  | 'workspace.reactivated'
  | 'member.invited'
  | 'invitation.resent'
  | 'invitation.revoked'
  | 'invitation.accepted'
  | 'member.role_changed'
  | 'member.removed'
  | 'member.left'
  | 'ownership.transferred'

/** A person an audit row names: the account id and the name it carries now. */
export interface WorkspaceAuditPersonClient {
  userId: string
  /** The account's display name; empty when the account no longer exists. */
  name: string
}

/** One row of a workspace's audit trail. */
export interface WorkspaceAuditEntryClient {
  id: string
  /** When the change was decided, an ISO-8601 instant. */
  at: string
  type: WorkspaceAuditType
  /** Who made the change, `null` for a job or an operator. */
  actor: WorkspaceAuditPersonClient | null
  /** The member the event is about, `null` when it is about none. */
  subject: WorkspaceAuditPersonClient | null
  /** The invited address, `null` when the event has none or the reader may not see addresses. */
  email: string | null
  /** The role an invitation carries, `null` for any other event. */
  role: string | null
  /** The role before a role change, `null` for any other event. */
  fromRole: string | null
  /** The role after a role change, `null` for any other event. */
  toRole: string | null
}

/** One page of a workspace's audit trail, newest first. */
export interface WorkspaceAuditPage {
  items: WorkspaceAuditEntryClient[]
  nextCursor: string | null
}

/**
 * The parameters of an audit read: the page, the window and the filters.
 *
 * The server's bounds are its own and are not repeated here: the window is the last 30 days ending
 * at `to` unless `from` says otherwise and is at most 90 days wide, and a value it cannot read is
 * answered with 400. A cursor is bound to the workspace, not to the filters: keep the same filters
 * while paging, and drop the cursor when a filter changes. When `to` is omitted the server takes the
 * current time again on every request, so send the same `to` (and `from`) on every page of one walk.
 */
export interface WorkspaceAuditParams extends WorkspacePageParams {
  /** Inclusive lower bound, an ISO-8601 instant with seconds and an offset: `2026-12-01T00:00:00Z`. */
  from?: string
  /** Exclusive upper bound, in the same form. Default: now. */
  to?: string
  /** Only events of these types. */
  types?: readonly WorkspaceAuditType[]
  /** Only events this user made. */
  actorUserId?: string
  /** Only events about this member. */
  subjectUserId?: string
}
