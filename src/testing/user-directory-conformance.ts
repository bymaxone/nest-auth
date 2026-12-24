/**
 * @fileoverview Runs the rules of the user directory port against any adapter a host writes:
 * tenant isolation and the safe projection of reads, order, paging and filters, and the
 * compare-and-set writes with their last-holder guard.
 *
 * The guarded writes are the rules the administrative surface builds its safety on, and an adapter
 * that breaks one leaves a tenant without an administrator without any error.
 *
 * @layer Testing
 */

import { makeDirectoryKit, UserDirectoryCaseSkipped } from './user-directory-case-kit'
import type {
  UserDirectoryCaseResult,
  UserDirectoryCaseStatus,
  UserDirectoryConformanceCase,
  UserDirectoryConformanceOptions,
  UserDirectoryConformanceReport,
  UserDirectoryPortAdapter
} from './user-directory-conformance.types'
import { deleteCases } from './user-directory-delete-cases'
import { readCases } from './user-directory-read-cases'
import { spellingCases } from './user-directory-spelling-cases'
import { writeCases } from './user-directory-write-cases'

const CASES = [...readCases, ...writeCases, ...deleteCases, ...spellingCases]

/** The rule ids of every case the kit has, in run order, including `read.across-tenants-tie`, which an adapter without `seedWithId` does not run. */
export const userDirectoryConformanceCaseNames: readonly string[] = CASES.map((c) => c.name)

/**
 * The cases of the kit, one per rule, to register under the caller's own test runner.
 *
 * @param adapter - The directory port under test, with a way to store accounts.
 * @param options - `requireAll` turns a case skipped for a missing optional directory method into a failure.
 *   The case `read.across-tenants-tie` is not part of the list when the adapter has no `seedWithId`,
 *   so it is neither run, counted nor skipped.
 * @returns The cases, in order.
 * @example
 * for (const c of userDirectoryPortConformanceCases(adapter)) it(c.name, c.run)
 */
export function userDirectoryPortConformanceCases(
  adapter: UserDirectoryPortAdapter,
  options: UserDirectoryConformanceOptions = {}
): UserDirectoryConformanceCase[] {
  const requireAll = options.requireAll === true
  return CASES.filter((c) => c.applies?.(adapter) !== false).map((c) => ({
    name: c.name,
    run: async (): Promise<void> => {
      await adapter.reset?.()
      await c.run(makeDirectoryKit(adapter, requireAll))
    }
  }))
}

/** Runs one case and describes how it ended. */
async function runOne(c: UserDirectoryConformanceCase): Promise<UserDirectoryCaseResult> {
  try {
    await c.run()
    return { name: c.name, status: 'passed' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      name: c.name,
      status: error instanceof UserDirectoryCaseSkipped ? 'skipped' : 'failed',
      error: message
    }
  }
}

/**
 * Runs every rule against the adapter and reports how each case ended. It never throws for a
 * broken rule; read `failed` and `skipped` on the report.
 *
 * @param adapter - The directory port under test, with a way to store accounts.
 * @param options - `requireAll` turns a case skipped for a missing optional directory method into a failure.
 *   The case `read.across-tenants-tie` is not part of the list when the adapter has no `seedWithId`,
 *   so it is neither run, counted nor skipped.
 * @returns The report: one result per case and the three counts.
 * @example
 * const report = await runUserDirectoryPortConformance(adapter, { requireAll: true })
 * if (report.failed > 0) throw new Error(JSON.stringify(report.results))
 */
export async function runUserDirectoryPortConformance(
  adapter: UserDirectoryPortAdapter,
  options: UserDirectoryConformanceOptions = {}
): Promise<UserDirectoryConformanceReport> {
  const results: UserDirectoryCaseResult[] = []
  for (const c of userDirectoryPortConformanceCases(adapter, options)) results.push(await runOne(c))
  const count = (status: UserDirectoryCaseStatus): number =>
    results.filter((r) => r.status === status).length
  return { results, passed: count('passed'), failed: count('failed'), skipped: count('skipped') }
}
