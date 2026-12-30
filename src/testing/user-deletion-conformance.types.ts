/**
 * @fileoverview The types of the user deletion conformance kit: the adapter a host writes, the
 * options of a run and the report it returns.
 *
 * @layer Testing
 */

import type { AuthUser, IUserRepository } from '../server/interfaces/user-repository.interface'

/** The account the kit asks a host to store: an account with no deletion scheduled. */
export interface UserDeletionSeed {
  /** The tenant the account belongs to. */
  tenantId: string
  /** The status value the row holds; the kit compares it through `expectedStatus`. */
  status: string
}

/**
 * The part of `IUserRepository` the kit judges: the read that shows what a write left, and the
 * three scheduled-deletion methods, which a host that enables `accountDeletion.graceDays` provides
 * together.
 */
export type UserDeletionRepository = Pick<IUserRepository, 'findById'> &
  Partial<Pick<IUserRepository, 'scheduleDeletion' | 'cancelScheduledDeletion' | 'beginDeletion'>>

/**
 * The adapter a host hands to the kit: its repository and a way to store accounts. An id the kit
 * invents for an account that does not exist is a UUID string, so a store whose ids have another shape
 * must accept one and answer `not_found`.
 */
export interface UserDeletionPortAdapter {
  /** The repository under test. */
  repository: UserDeletionRepository
  /**
   * Stores an account that has no deletion scheduled, with both deletion columns `null`, and
   * returns the row the store holds, with its id.
   */
  seed: (account: UserDeletionSeed) => Promise<AuthUser>
  /**
   * Optional: stores an account under the id the kit hands it, which is the id the host's own `seed`
   * returned for the first account. The tenant-scope cases use it to put one id in two tenants, as a
   * store whose ids are unique only within a tenant holds them. Without it the second account gets an id
   * of its own, and what is not proved is that one id held by two tenants stays apart.
   */
  seedWithId?: (account: UserDeletionSeed, id: string) => Promise<AuthUser>
  /** The status value the kit seeds with. */
  status: string
  /**
   * A second status value the column accepts, different from `status`. The status-compare cases send it
   * as the expected status, so it must be a value the store can hold: an enum column rejects any other.
   */
  otherStatus: string
  /** Optional: empties the store. Called before each case; every case uses fresh tenant ids, so a host may leave it out. */
  reset?: () => Promise<void>
}

/** Options of a run. */
export interface UserDeletionConformanceOptions {
  /**
   * Turn a case that needs a scheduled-deletion method the repository lacks into a failure instead of a
   * skip. Defaults to `false`. The library needs the three methods together once `accountDeletion.graceDays`
   * is above `0`, so a host that enables the feature sets it.
   */
  requireAll?: boolean
}

/** How one case ended. */
export type UserDeletionCaseStatus = 'passed' | 'failed' | 'skipped'

/** The outcome of one case. */
export interface UserDeletionCaseResult {
  /** The rule id, for example `begin.exact-date`. */
  name: string
  /** How the case ended. */
  status: UserDeletionCaseStatus
  /** The failure or the reason for the skip. */
  error?: string
}

/** The report of a run. */
export interface UserDeletionConformanceReport {
  /** One result per case, in order. */
  results: UserDeletionCaseResult[]
  /** How many cases passed. */
  passed: number
  /** How many cases failed. */
  failed: number
  /** How many cases were skipped because the repository lacks a method; a skipped case is never counted as passed. */
  skipped: number
}

/** One case, to run under the caller's own test runner. */
export interface UserDeletionConformanceCase {
  /** The rule id. */
  name: string
  /**
   * Runs the case. Rejects when the rule is broken, and with a `UserDeletionCaseSkipped` when the
   * repository lacks a method the case needs and `requireAll` is off.
   */
  run: () => Promise<void>
}
