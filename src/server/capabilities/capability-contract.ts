/**
 * @fileoverview The capability contract of `@bymax-one/nest-core`, declared locally because that
 * package is an optional peer and never imported here. A spec compares each declaration with the
 * installed core's.
 * @layer server/capabilities
 */

/** The revision of the contract a contribution is written against. */
export const CAPABILITY_CONTRACT_VERSION = 1

/** The Reflect metadata key the core reads to find a contributor and the names it may use. */
export const CAPABILITY_CONTRIBUTOR_METADATA = 'bymax-one:capability-contributor'

/** One feature, on or off. Omitting `isPublic` keeps the entry out of the public document. */
export interface CapabilityEntry {
  readonly name: string
  readonly isEnabled: boolean
  readonly isPublic?: boolean
}

/** What one contributor says about itself. */
export interface CapabilityContribution {
  readonly contractVersion: typeof CAPABILITY_CONTRACT_VERSION
  readonly package: string
  readonly version: string
  readonly capabilities: readonly CapabilityEntry[]
}
