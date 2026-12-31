/**
 * @fileoverview The types of the authentication event conformance kit: the adapter a host writes, the
 * options of a run and the report it returns.
 *
 * @layer Testing
 */

import type { IAuthEventRepository } from '../server/interfaces/auth-event-repository.interface'

/**
 * The adapter a host hands to the kit: its port and, optionally, a way to empty it.
 *
 * Cases isolate themselves with a tenant id of their own and a window of one random day between 2001 and
 * 2019, so they run against a store that holds other rows. Point the kit at a test database: it appends
 * rows dated 2001 to 2019, so a store that expires rows with a TTL, or that partitions on `at` and drops
 * or refuses old partitions, would lose or reject them. The case `purge.platform-scope` deletes every
 * platform event dated before its day, whoever wrote it, and runs without `reset`: the database must be
 * disposable even when the adapter has none.
 */
export interface AuthEventPortAdapter {
  /** The authentication event port under test. */
  repository: IAuthEventRepository
  /**
   * Deletes every event of the store. The case that deletes across every tenant needs it:
   * without it the case is skipped, and `requireAll` turns the skip into a failure. It deletes
   * everything the database holds, so point the kit at a disposable one.
   */
  reset?: () => Promise<void>
}

/** Options of a run. */
export interface AuthEventConformanceOptions {
  /** Turn a case that needs an optional hook into a failure instead of a skip. Defaults to `false`. */
  requireAll?: boolean
}

/** How one case ended. */
export type AuthEventCaseStatus = 'passed' | 'failed' | 'skipped'

/** The outcome of one case. */
export interface AuthEventCaseResult {
  /** The rule id, for example `list.scope.tenant-isolation`. */
  name: string
  /** How the case ended. */
  status: AuthEventCaseStatus
  /** The failure or the reason for the skip. */
  error?: string
}

/** The report of a run. */
export interface AuthEventConformanceReport {
  /** One result per case, in order. */
  results: AuthEventCaseResult[]
  /** How many cases passed. */
  passed: number
  /** How many cases failed. */
  failed: number
  /** How many cases were skipped because the adapter lacks an optional hook. */
  skipped: number
}

/** One case, to run under the caller's own test runner. */
export interface AuthEventConformanceCase {
  /** The rule id. */
  name: string
  /** Runs the case. Rejects when the rule is broken, and with an `AuthEventCaseSkipped` when the adapter lacks a hook the case needs and `requireAll` is off. */
  run: () => Promise<void>
}
