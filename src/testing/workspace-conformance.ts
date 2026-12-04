/**
 * @fileoverview Runs the workspace port rules against any adapter a host writes.
 *
 * The kit checks the answers and the stored state the two ports promise. It does not check the
 * audit rows: the port still requires them in the same transaction as the write, and a host
 * verifies that against its own audit table.
 *
 * @layer Testing
 */

import { makeCaseKit, WorkspaceCaseSkipped } from './case-kit'
import { concurrentCases } from './concurrent-cases'
import { membershipCases } from './membership-cases'
import { ownerCases } from './owner-cases'
import { workspaceCases, type KitCase } from './workspace-cases'
import type {
  WorkspaceCaseResult,
  WorkspaceConformanceCase,
  WorkspaceConformanceOptions,
  WorkspaceConformanceReport,
  WorkspacePortAdapter
} from './workspace-conformance.types'

const ALL_CASES: KitCase[] = [
  ...workspaceCases,
  ...membershipCases,
  ...ownerCases,
  ...concurrentCases
]

/** The rule ids the kit checks, in run order. */
export const workspaceConformanceCaseNames: readonly string[] = ALL_CASES.map((c) => c.name)

/**
 * The cases of the kit, one per rule, to register under the caller's own test runner.
 *
 * Each case calls `adapter.reset` first when it is given, builds its own tenant, workspace and
 * user ids, and rejects when its rule is broken. A case that needs an arrange hook the adapter
 * does not provide rejects with `WorkspaceCaseSkipped`, or with a plain failure under `requireAll`.
 *
 * @param adapter - The ports under test and the role names.
 * @param options - `requireAll` turns a skipped case into a failure.
 * @returns The cases, in order.
 * @example
 * for (const c of workspacePortConformanceCases(adapter)) it(c.name, c.run)
 */
export function workspacePortConformanceCases(
  adapter: WorkspacePortAdapter,
  options: WorkspaceConformanceOptions = {}
): WorkspaceConformanceCase[] {
  const requireAll = options.requireAll === true
  return ALL_CASES.map((c) => ({
    name: c.name,
    run: async (): Promise<void> => {
      await adapter.reset?.()
      await c.run(makeCaseKit(adapter, requireAll))
    }
  }))
}

/** Runs one case and describes how it ended. */
async function runOne(c: WorkspaceConformanceCase): Promise<WorkspaceCaseResult> {
  try {
    await c.run()
    return { name: c.name, status: 'passed' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (error instanceof WorkspaceCaseSkipped) {
      return { name: c.name, status: 'skipped', error: message }
    }
    return { name: c.name, status: 'failed', error: message }
  }
}

/**
 * Runs every rule against the adapter and reports how each case ended. It never throws for a broken
 * rule; read `failed` and `skipped` on the report.
 *
 * @param adapter - The ports under test and the role names.
 * @param options - `requireAll` turns a skipped case into a failure.
 * @returns The report: one result per case and the three counts.
 * @example
 * const report = await runWorkspacePortConformance(adapter, { requireAll: true })
 * if (report.failed > 0) throw new Error(JSON.stringify(report.results))
 */
export async function runWorkspacePortConformance(
  adapter: WorkspacePortAdapter,
  options: WorkspaceConformanceOptions = {}
): Promise<WorkspaceConformanceReport> {
  const results: WorkspaceCaseResult[] = []
  for (const c of workspacePortConformanceCases(adapter, options)) results.push(await runOne(c))
  const count = (status: string): number => results.filter((r) => r.status === status).length
  return { results, passed: count('passed'), failed: count('failed'), skipped: count('skipped') }
}
