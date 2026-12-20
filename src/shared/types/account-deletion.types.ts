/**
 * @fileoverview What deleting the signed-in account would meet, as the account's own session reads it.
 *
 * @layer Types
 */

import type { WorkspaceStatusClient } from './workspace.types'

/** A workspace the account solely owns, so one that refuses the deletion until it is resolved. */
export interface BlockingWorkspace {
  /** The workspace's id. */
  id: string
  /** Its display name. */
  name: string
  /** Its lifecycle state; a workspace already pending deletion or deleted never blocks. */
  status: WorkspaceStatusClient
}

/** The state of the signed-in account's deletion. */
export interface AccountDeletionStatus {
  /** `none` until a deletion is scheduled. */
  status: 'none' | 'scheduled'
  /** When a scheduled deletion becomes final, ISO 8601, or `null` when none is scheduled. */
  deleteAfter: string | null
  /** The grace period in days; `0` deletes at once. */
  graceDays: number
  /** The workspaces the account solely owns, at most 100. Each refuses a deletion until resolved. */
  blockingWorkspaces: BlockingWorkspace[]
}

/** What the account does with one workspace it solely owns before it is deleted. */
export interface WorkspaceResolution {
  /** The workspace. */
  workspaceId: string
  /** `transfer` hands it to `toUserId`; `delete` schedules it for deletion. */
  action: 'transfer' | 'delete'
  /** The member who becomes an owner. Required with `transfer`, refused with `delete`. */
  toUserId?: string
}
