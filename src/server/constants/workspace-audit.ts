/**
 * @fileoverview The fixed rules of a workspace audit read: which event types a trail holds and how
 * wide a window may be.
 *
 * @layer Constant
 */

import type { WorkspaceAuditType } from '../interfaces/workspace-audit-repository.interface'

/**
 * The event types a trail can hold: every type the mutating ports persist, plus the three
 * invitation events the library appends. `access.denied` and `workspace.switched` are hook-only
 * and never reach a store, so a filter naming them could only ever match nothing.
 */
export const WORKSPACE_AUDIT_TYPES = [
  'workspace.created',
  'workspace.renamed',
  'workspace.deletion_scheduled',
  'workspace.restored',
  'workspace.deleted',
  'workspace.suspended',
  'workspace.reactivated',
  'member.invited',
  'invitation.resent',
  'invitation.revoked',
  'invitation.accepted',
  'member.role_changed',
  'member.removed',
  'member.left',
  'ownership.transferred'
] as const satisfies readonly WorkspaceAuditType[]

/** One day, in milliseconds. */
const DAY_MS = 86_400_000

/** The window a read covers when the caller names none: the last 30 days. */
export const WORKSPACE_AUDIT_DEFAULT_WINDOW_MS = 30 * DAY_MS

/** The widest window a read may cover, whatever the caller asks: 90 days. */
export const WORKSPACE_AUDIT_MAX_WINDOW_MS = 90 * DAY_MS
