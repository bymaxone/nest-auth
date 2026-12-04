/**
 * @fileoverview The types of the workspace port conformance kit: the adapter a host writes, the
 * options of a run and the report it returns.
 *
 * @layer Testing
 */

import type {
  IMembershipRepository,
  MembershipRef
} from '../server/interfaces/membership-repository.interface'
import type { IWorkspaceRepository } from '../server/interfaces/workspace-repository.interface'

/** What the kit needs from a host to arrange state the ports cannot reach. All are optional. */
export interface WorkspacePortHooks {
  /**
   * Called before a user id is first used, so a host whose memberships reference its user table
   * can insert that user.
   */
  prepareUser?: (ref: { tenantId: string; userId: string }) => Promise<void>
  /** Marks a membership `suspended`; no port method does it. Cases that need it are skipped without it. */
  suspendMembership?: (ref: MembershipRef) => Promise<void>
  /** Set to `true` when `createWithOwner` enforces `maxWorkspacesPerUser`; the cap case is skipped otherwise. */
  enforcesOwnerCap?: boolean
}

/** The adapter a host hands to the kit: its two repositories and the two role names the kit may use. */
export interface WorkspacePortAdapter {
  /** The workspace port under test. */
  workspaces: IWorkspaceRepository
  /** The membership port under test. */
  memberships: IMembershipRepository
  /** The role that owns a workspace. */
  ownerRole: string
  /** One role below the owner; the kit grants it to members it adds. */
  memberRole: string
  /**
   * Optional: empties the store. Called before each case. Every case uses fresh tenant, workspace
   * and user ids, so a host may leave it out and run the kit on a database that already holds rows.
   */
  reset?: () => Promise<void>
  /** Optional arrange hooks. */
  hooks?: WorkspacePortHooks
}

/** Options of a run. */
export interface WorkspaceConformanceOptions {
  /** Turn a case that needs a missing hook into a failure instead of a skip. Defaults to `false`. */
  requireAll?: boolean
}

/** How one case ended. */
export type WorkspaceCaseStatus = 'passed' | 'failed' | 'skipped'

/** The outcome of one case. */
export interface WorkspaceCaseResult {
  /** The rule id, for example `m.changeRole.sole-owner-last_owner`. */
  name: string
  /** How the case ended. */
  status: WorkspaceCaseStatus
  /** The failure or the reason for the skip. */
  error?: string
}

/** The report of a run. */
export interface WorkspaceConformanceReport {
  /** One result per case, in order. */
  results: WorkspaceCaseResult[]
  /** How many cases passed. */
  passed: number
  /** How many cases failed. */
  failed: number
  /** How many cases were skipped for want of a hook; a caller that wants none passes `requireAll`. */
  skipped: number
}

/** One case, to run under the caller's own test runner. */
export interface WorkspaceConformanceCase {
  /** The rule id. */
  name: string
  /**
   * Runs the case. Rejects when the rule is broken, and with a {@link WorkspaceCaseSkipped} when
   * the case needs a hook the adapter does not provide and `requireAll` is off.
   */
  run: () => Promise<void>
}
