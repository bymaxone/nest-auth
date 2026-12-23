/**
 * @fileoverview Runs the rules of the platform user port against any adapter a host writes: the safe
 * projection, order, paging and filters of the reads, `create` and its refusal of a taken e-mail
 * address, and the compare-and-set writes with their last-holder guard.
 *
 * Platform accounts have no tenant, so every case starts from an empty store: the adapter's `reset`
 * runs before each one and deletes every platform user of the database it points at.
 *
 * @layer Testing
 */

import { makePlatformKit, PlatformUserCaseSkipped } from './platform-user-case-kit'
import type {
  PlatformUserCaseResult,
  PlatformUserCaseStatus,
  PlatformUserConformanceCase,
  PlatformUserConformanceOptions,
  PlatformUserConformanceReport,
  PlatformUserPortAdapter
} from './platform-user-conformance.types'
import { readCases } from './platform-user-read-cases'
import { writeCases } from './platform-user-write-cases'

const CASES = [...readCases, ...writeCases]

/** The rule ids the kit checks, in run order. */
export const platformUserConformanceCaseNames: readonly string[] = CASES.map((c) => c.name)

/**
 * The cases of the kit, one per rule, to register under the caller's own test runner.
 *
 * @param adapter - The platform user port under test, with a way to store accounts and to empty the store.
 * @param options - `requireAll` turns a skipped case into a failure.
 * @returns The cases, in order.
 * @example
 * for (const c of platformUserPortConformanceCases(adapter)) it(c.name, c.run)
 */
export function platformUserPortConformanceCases(
  adapter: PlatformUserPortAdapter,
  options: PlatformUserConformanceOptions = {}
): PlatformUserConformanceCase[] {
  const requireAll = options.requireAll === true
  return CASES.map((c) => ({
    name: c.name,
    run: async (): Promise<void> => {
      await adapter.reset()
      await c.run(makePlatformKit(adapter, requireAll))
    }
  }))
}

/** Runs one case and describes how it ended. */
async function runOne(c: PlatformUserConformanceCase): Promise<PlatformUserCaseResult> {
  try {
    await c.run()
    return { name: c.name, status: 'passed' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      name: c.name,
      status: error instanceof PlatformUserCaseSkipped ? 'skipped' : 'failed',
      error: message
    }
  }
}

/**
 * Runs every rule against the adapter and reports how each case ended. It never throws for a
 * broken rule; read `failed` and `skipped` on the report.
 *
 * @param adapter - The platform user port under test, with a way to store accounts and to empty the store.
 * @param options - `requireAll` turns a skipped case into a failure.
 * @returns The report: one result per case and the three counts.
 * @example
 * const report = await runPlatformUserPortConformance(adapter, { requireAll: true })
 * if (report.failed > 0) throw new Error(JSON.stringify(report.results))
 */
export async function runPlatformUserPortConformance(
  adapter: PlatformUserPortAdapter,
  options: PlatformUserConformanceOptions = {}
): Promise<PlatformUserConformanceReport> {
  const results: PlatformUserCaseResult[] = []
  for (const c of platformUserPortConformanceCases(adapter, options)) results.push(await runOne(c))
  const count = (status: PlatformUserCaseStatus): number =>
    results.filter((r) => r.status === status).length
  return { results, passed: count('passed'), failed: count('failed'), skipped: count('skipped') }
}
