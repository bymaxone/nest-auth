/**
 * @fileoverview Runs the rules of the tenant registry port against any adapter a host writes: the
 * three lookups, the unique constraints of `create` and `update`, the version guard, and the optional
 * list and counts.
 *
 * A registry that breaks a unique rule lets two tenants answer to one host, and one that breaks the
 * version guard lets two writers overwrite each other without any error.
 *
 * @layer Testing
 */

import { makeTenantKit, TenantRegistryCaseSkipped } from './tenant-registry-case-kit'
import type { TenantKitCase } from './tenant-registry-case-kit'
import type {
  TenantRegistryCaseResult,
  TenantRegistryCaseStatus,
  TenantRegistryConformanceCase,
  TenantRegistryConformanceOptions,
  TenantRegistryConformanceReport,
  TenantRegistryPortAdapter
} from './tenant-registry-conformance.types'
import { createCases } from './tenant-registry-create-cases'
import { limitCases } from './tenant-registry-limits-cases'
import { listCases } from './tenant-registry-list-cases'
import { nearMissCases } from './tenant-registry-near-miss-cases'
import { noSearchCases } from './tenant-registry-no-search-cases'
import { raceCases } from './tenant-registry-race-cases'
import { readCases } from './tenant-registry-read-cases'
import { searchCases } from './tenant-registry-search-cases'
import { sequenceCases } from './tenant-registry-sequence-cases'
import { stateCases } from './tenant-registry-state-cases'
import { updateCases } from './tenant-registry-update-cases'

const CASES: readonly TenantKitCase[] = [
  ...readCases,
  ...nearMissCases,
  ...createCases,
  ...updateCases,
  ...listCases,
  ...noSearchCases,
  ...searchCases,
  ...raceCases,
  ...stateCases,
  ...sequenceCases,
  ...limitCases
]

/** The rule ids the kit checks, in run order. */
export const tenantRegistryConformanceCaseNames: readonly string[] = CASES.map((c) => c.name)

/**
 * The cases of the kit, one per rule, to register under the caller's own test runner.
 *
 * @param adapter - The registry under test.
 * @param options - `requireAll` turns a skipped case into a failure.
 * @returns The cases, in order.
 * @example
 * for (const c of tenantRegistryPortConformanceCases(adapter)) it(c.name, c.run)
 */
export function tenantRegistryPortConformanceCases(
  adapter: TenantRegistryPortAdapter,
  options: TenantRegistryConformanceOptions = {}
): TenantRegistryConformanceCase[] {
  const requireAll = options.requireAll === true
  return CASES.map((c) => ({
    name: c.name,
    run: async (): Promise<void> => {
      await adapter.reset?.()
      await c.run(makeTenantKit(adapter, requireAll))
    }
  }))
}

/** Runs one case and describes how it ended. */
async function runOne(c: TenantRegistryConformanceCase): Promise<TenantRegistryCaseResult> {
  try {
    await c.run()
    return { name: c.name, status: 'passed' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      name: c.name,
      status: error instanceof TenantRegistryCaseSkipped ? 'skipped' : 'failed',
      error: message
    }
  }
}

/**
 * Runs every rule against the adapter and reports how each case ended. It never throws for a
 * broken rule; read `failed` and `skipped` on the report.
 *
 * @param adapter - The registry under test.
 * @param options - `requireAll` turns a skipped case into a failure.
 * @returns The report: one result per case and the three counts.
 * @example
 * const report = await runTenantRegistryPortConformance(adapter, { requireAll: true })
 * if (report.failed > 0) throw new Error(JSON.stringify(report.results))
 */
export async function runTenantRegistryPortConformance(
  adapter: TenantRegistryPortAdapter,
  options: TenantRegistryConformanceOptions = {}
): Promise<TenantRegistryConformanceReport> {
  const results: TenantRegistryCaseResult[] = []
  for (const c of tenantRegistryPortConformanceCases(adapter, options))
    results.push(await runOne(c))
  const count = (status: TenantRegistryCaseStatus): number =>
    results.filter((r) => r.status === status).length
  return { results, passed: count('passed'), failed: count('failed'), skipped: count('skipped') }
}
