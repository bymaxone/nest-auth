/**
 * @fileoverview Runs the rules of the user deletion port against any adapter a host writes: the
 * three methods that schedule a deletion, cancel it and claim it, each with its tenant scope,
 * its refusals and the one winner among calls made at once.
 *
 * A pass on one run does not prove an adapter atomic. The concurrent cases start calls together and
 * judge what they left, and a store that checks and writes in two steps can pass them by luck of timing.
 * Run them against a real database, and read the write as a single conditional statement or
 * transaction.
 *
 * @layer Testing
 */

import { beginCases } from './user-deletion-begin-cases'
import { cancelCases } from './user-deletion-cancel-cases'
import { makeDeletionKit, UserDeletionCaseSkipped } from './user-deletion-case-kit'
import type {
  UserDeletionCaseResult,
  UserDeletionCaseStatus,
  UserDeletionConformanceCase,
  UserDeletionConformanceOptions,
  UserDeletionConformanceReport,
  UserDeletionPortAdapter
} from './user-deletion-conformance.types'
import { raceCases } from './user-deletion-race-cases'
import { scheduleCases } from './user-deletion-schedule-cases'

const CASES = [...scheduleCases, ...cancelCases, ...beginCases, ...raceCases]

/** The rule ids of every case the kit has, in run order. */
export const userDeletionConformanceCaseNames: readonly string[] = CASES.map((c) => c.name)

/**
 * The cases of the kit, one per rule, to register under the caller's own test runner.
 *
 * @param adapter - The repository under test, with a way to store accounts.
 * @param options - `requireAll` turns a case that needs a missing scheduled-deletion method into a failure.
 * @returns The cases, in order.
 * @example
 * for (const c of userDeletionPortConformanceCases(adapter, { requireAll: true })) it(c.name, c.run)
 */
export function userDeletionPortConformanceCases(
  adapter: UserDeletionPortAdapter,
  options: UserDeletionConformanceOptions = {}
): UserDeletionConformanceCase[] {
  const requireAll = options.requireAll === true
  return CASES.map((c) => ({
    name: c.name,
    run: async (): Promise<void> => {
      await adapter.reset?.()
      await c.run(makeDeletionKit(adapter, requireAll))
    }
  }))
}

/** Runs one case and describes how it ended. */
async function runOne(c: UserDeletionConformanceCase): Promise<UserDeletionCaseResult> {
  try {
    await c.run()
    return { name: c.name, status: 'passed' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      name: c.name,
      status: error instanceof UserDeletionCaseSkipped ? 'skipped' : 'failed',
      error: message
    }
  }
}

/**
 * Runs every rule against the adapter and reports how each case ended. It never throws for a
 * broken rule; read `failed` and `skipped` on the report. A case that needs a method the repository
 * lacks is `skipped` and never counted as passed; with `requireAll` it fails instead.
 *
 * @param adapter - The repository under test, with a way to store accounts.
 * @param options - `requireAll` turns a skipped case into a failure.
 * @returns The report: one result per case and the three counts.
 * @example
 * const report = await runUserDeletionPortConformance(adapter, { requireAll: true })
 * if (report.failed > 0) throw new Error(JSON.stringify(report.results))
 */
export async function runUserDeletionPortConformance(
  adapter: UserDeletionPortAdapter,
  options: UserDeletionConformanceOptions = {}
): Promise<UserDeletionConformanceReport> {
  const results: UserDeletionCaseResult[] = []
  for (const c of userDeletionPortConformanceCases(adapter, options)) results.push(await runOne(c))
  const count = (status: UserDeletionCaseStatus): number =>
    results.filter((r) => r.status === status).length
  return { results, passed: count('passed'), failed: count('failed'), skipped: count('skipped') }
}
