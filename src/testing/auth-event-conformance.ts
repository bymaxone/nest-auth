/**
 * @fileoverview Runs the rules of the authentication event port against any adapter a host writes:
 * what `append` stores, how a read is scoped to a tenant, several tenants, the platform plane or none,
 * how it filters and takes its window, how it orders and pages, and what `purge` deletes.
 *
 * Every case arranges its own rows under a tenant of its own and inside one random day, so the cases
 * need no empty store; the case that purges across every tenant needs the adapter's `reset`. The case
 * `purge.platform-scope` deletes the platform events dated before its day without it, so the database
 * must be disposable either way.
 *
 * @layer Testing
 */

import { appendCases } from './auth-event-append-cases'
import { AuthEventCaseSkipped, makeAuthEventKit } from './auth-event-case-kit'
import type {
  AuthEventCaseResult,
  AuthEventCaseStatus,
  AuthEventConformanceCase,
  AuthEventConformanceOptions,
  AuthEventConformanceReport,
  AuthEventPortAdapter
} from './auth-event-conformance.types'
import { countIpCases } from './auth-event-count-ip-cases'
import { countReasonCases } from './auth-event-count-reason-cases'
import { filterCases } from './auth-event-filter-cases'
import { pageCases } from './auth-event-page-cases'
import { purgeCases } from './auth-event-purge-cases'
import { scopeCases } from './auth-event-scope-cases'
import { windowCases } from './auth-event-window-cases'

const CASES = [
  ...appendCases,
  ...scopeCases,
  ...filterCases,
  ...windowCases,
  ...pageCases,
  ...purgeCases,
  ...countReasonCases,
  ...countIpCases
]

/** The rule ids the kit checks, in run order. */
export const authEventConformanceCaseNames: readonly string[] = CASES.map((c) => c.name)

/**
 * The cases of the kit, one per rule, to register under the caller's own test runner.
 *
 * @param adapter - The authentication event port under test.
 * @param options - `requireAll` turns a skipped case into a failure.
 * @returns The cases, in order.
 * @example
 * for (const c of authEventPortConformanceCases(adapter)) it(c.name, c.run)
 */
export function authEventPortConformanceCases(
  adapter: AuthEventPortAdapter,
  options: AuthEventConformanceOptions = {}
): AuthEventConformanceCase[] {
  const requireAll = options.requireAll === true
  return CASES.map((c) => ({
    name: c.name,
    run: async (): Promise<void> => {
      await c.run(makeAuthEventKit(adapter, requireAll))
    }
  }))
}

/** Runs one case and describes how it ended. */
async function runOne(c: AuthEventConformanceCase): Promise<AuthEventCaseResult> {
  try {
    await c.run()
    return { name: c.name, status: 'passed' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      name: c.name,
      status: error instanceof AuthEventCaseSkipped ? 'skipped' : 'failed',
      error: message
    }
  }
}

/**
 * Runs every rule against the adapter and reports how each case ended. It never throws for a
 * broken rule; read `failed` and `skipped` on the report.
 *
 * @param adapter - The authentication event port under test.
 * @param options - `requireAll` turns a skipped case into a failure.
 * @returns The report: one result per case and the three counts.
 * @example
 * const report = await runAuthEventPortConformance(adapter, { requireAll: true })
 * if (report.failed > 0) throw new Error(JSON.stringify(report.results))
 */
export async function runAuthEventPortConformance(
  adapter: AuthEventPortAdapter,
  options: AuthEventConformanceOptions = {}
): Promise<AuthEventConformanceReport> {
  const results: AuthEventCaseResult[] = []
  for (const c of authEventPortConformanceCases(adapter, options)) results.push(await runOne(c))
  const count = (status: AuthEventCaseStatus): number =>
    results.filter((r) => r.status === status).length
  return { results, passed: count('passed'), failed: count('failed'), skipped: count('skipped') }
}
