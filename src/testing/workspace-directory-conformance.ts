/**
 * @fileoverview Runs the directory-read rules against the workspace repository a host writes.
 *
 * Kept apart from {@link workspacePortConformanceCases} because the four methods are optional: a host that
 * does not read workspaces for an operator console has no use for them, and its report must not change.
 *
 * @layer Testing
 */

import { makeCaseKit, WorkspaceCaseSkipped } from './case-kit'
import type {
  WorkspaceCaseResult,
  WorkspaceConformanceCase,
  WorkspaceConformanceOptions,
  WorkspaceConformanceReport,
  WorkspacePortAdapter
} from './workspace-conformance.types'
import { workspaceDirectoryCases } from './workspace-directory-cases'

/** The rule ids the directory kit checks, in run order. */
export const workspaceDirectoryCaseNames: readonly string[] = workspaceDirectoryCases.map(
  (c) => c.name
)

/**
 * The cases of the directory reads, one per rule, to register under the caller's own test runner.
 *
 * A case whose method the adapter does not provide rejects with `WorkspaceCaseSkipped`, or with a plain
 * failure under `requireAll`.
 *
 * @param adapter - The ports under test and the role names.
 * @param options - `requireAll` turns a skipped case into a failure.
 * @returns The cases, in order.
 */
export function workspaceDirectoryConformanceCases(
  adapter: WorkspacePortAdapter,
  options: WorkspaceConformanceOptions = {}
): WorkspaceConformanceCase[] {
  const requireAll = options.requireAll === true
  return workspaceDirectoryCases.map((c) => ({
    name: c.name,
    run: async (): Promise<void> => {
      await adapter.reset?.()
      try {
        await c.run(makeCaseKit(adapter, requireAll))
      } catch (error) {
        if (requireAll && error instanceof WorkspaceCaseSkipped) {
          throw new Error(
            `the adapter does not provide a method this case reads: ${error.message}`,
            {
              cause: error
            }
          )
        }
        throw error
      }
    }
  }))
}

/**
 * Runs every directory rule and reports how each case ended. It never throws for a broken rule.
 *
 * @param adapter - The ports under test and the role names.
 * @param options - `requireAll` turns a skipped case into a failure.
 * @returns The report: one result per case and the three counts.
 */
export async function runWorkspaceDirectoryConformance(
  adapter: WorkspacePortAdapter,
  options: WorkspaceConformanceOptions = {}
): Promise<WorkspaceConformanceReport> {
  const results: WorkspaceCaseResult[] = []
  for (const c of workspaceDirectoryConformanceCases(adapter, options)) {
    try {
      await c.run()
      results.push({ name: c.name, status: 'passed' })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      const status = error instanceof WorkspaceCaseSkipped ? 'skipped' : 'failed'
      results.push({ name: c.name, status, error: message })
    }
  }
  const count = (status: string): number => results.filter((r) => r.status === status).length
  return { results, passed: count('passed'), failed: count('failed'), skipped: count('skipped') }
}
