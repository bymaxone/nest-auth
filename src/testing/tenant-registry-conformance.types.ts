/**
 * @fileoverview The types of the tenant registry conformance kit: the adapter a host writes, the
 * options of a run and the report it returns.
 *
 * @layer Testing
 */

import type {
  AuthTenant,
  ITenantRegistry,
  NewAuthTenant
} from '../server/interfaces/tenant-registry.interface'

/** The adapter a host hands to the kit: its registry and, when it has no `create`, a way to store a tenant. */
export interface TenantRegistryPortAdapter {
  /** The registry under test. */
  registry: ITenantRegistry
  /**
   * Stores a tenant exactly as given, with version 1, and returns the stored row. Needed only by a
   * registry without `create`, whose rows another system writes; a registry with `create` leaves it out,
   * and when both are given the kit arranges its tenants with `create`, so a `create` that alters what it
   * stores is seen. The cases that need the newest rows of a database give their tenants a `createdAt` far
   * in the future that grows with every run, so they work on a database that already holds rows.
   */
  seed?: (row: NewAuthTenant) => Promise<AuthTenant>
  /**
   * Optional: empties the store. Called before each case. Every case uses fresh ids, labels and domains,
   * so a host may leave it out and run the kit on a database that already holds rows.
   */
  reset?: () => Promise<void>
}

/** Options of a run. */
export interface TenantRegistryConformanceOptions {
  /** Turn a case that needs an optional method into a failure instead of a skip. Defaults to `false`. */
  requireAll?: boolean
}

/** How one case ended. */
export type TenantRegistryCaseStatus = 'passed' | 'failed' | 'skipped'

/** The outcome of one case. */
export interface TenantRegistryCaseResult {
  /** The rule id, for example `write.update.stale`. */
  name: string
  /** How the case ended. */
  status: TenantRegistryCaseStatus
  /** The failure or the reason for the skip. */
  error?: string
}

/** The report of a run. */
export interface TenantRegistryConformanceReport {
  /** One result per case, in order. */
  results: TenantRegistryCaseResult[]
  /** How many cases passed. */
  passed: number
  /** How many cases failed. */
  failed: number
  /** How many cases were skipped because the adapter lacks an optional method. */
  skipped: number
}

/** One case, to run under the caller's own test runner. */
export interface TenantRegistryConformanceCase {
  /** The rule id. */
  name: string
  /**
   * Runs the case. Rejects when the rule is broken, and with a `TenantRegistryCaseSkipped` when the
   * adapter lacks an optional method and `requireAll` is off.
   */
  run: () => Promise<void>
}
