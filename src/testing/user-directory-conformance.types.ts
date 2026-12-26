/**
 * @fileoverview The types of the user directory conformance kit: the adapter a host writes, the
 * options of a run and the report it returns.
 *
 * @layer Testing
 */

import type { IUserDirectoryRepository } from '../server/interfaces/user-directory-repository.interface'
import type { SafeAuthUser } from '../server/interfaces/user-repository.interface'

/** The account the kit asks a host to store, so the cases can arrange state the port cannot write. */
export interface UserDirectorySeed {
  /** The tenant the account belongs to. */
  tenantId: string
  /** The e-mail address; unique within the tenant. */
  email: string
  /** The display name. */
  name: string
  /** The role value. */
  role: string
  /** The status value. */
  status: string
  /** Whether the e-mail is verified. */
  emailVerified: boolean
  /** Whether MFA is enabled. */
  mfaEnabled: boolean
  /** When the account was created; the list order is built on it. */
  createdAt: Date
  /**
   * Secret fields the safe-projection cases seed so a store that selects them has something to leak.
   * A host whose rows have these columns MUST store them as given; the reads must never return them.
   */
  passwordHash?: string | null
  /** See {@link UserDirectorySeed.passwordHash}. */
  mfaSecret?: string
  /** See {@link UserDirectorySeed.passwordHash}. */
  mfaRecoveryCodes?: string[]
}

/** The vocabulary the kit writes with; the port is generic over role and status values. */
export interface UserDirectoryVocabulary {
  /** The role the tenant must keep a holder of. */
  adminRole: string
  /** A role that is not the admin role. */
  memberRole: string
  /** A status that is not blocked. */
  activeStatus: string
  /** A status the host counts as blocked; the kit passes it as `blockedStatuses`, and the spelling cases also pass it in another letter case. */
  blockedStatus: string
}

/** The adapter a host hands to the kit: its directory port, a way to store accounts and its vocabulary. */
export interface UserDirectoryPortAdapter {
  /** The directory port under test. */
  directory: IUserDirectoryRepository
  /** Stores an account as given and returns the row the store holds, with its id. */
  seed: (account: UserDirectorySeed) => Promise<SafeAuthUser>
  /**
   * Optional: stores an account under the id the kit names and returns its row. Two cases use it. The
   * tie case, where accounts of different tenants share an instant and an id, needs it. The
   * across-tenants list case uses it to give the older accounts the larger ids, so a list that orders by
   * id before the creation instant fails; without it that case still runs, with the ids the adapter's `seed`
   * assigns. The kit names a UUID, so a store whose ids have another format cannot run the tie case.
   * A host whose user ids are unique across every tenant leaves it out, because the tie cannot arise there,
   * and the tie case is then not part of the list: it is neither run, counted nor skipped, with or without `requireAll`.
   */
  seedWithId?: (account: UserDirectorySeed, id: string) => Promise<SafeAuthUser>
  /** The role and status values the kit may use. */
  vocabulary: UserDirectoryVocabulary
  /**
   * Optional: empties the store. Called before each case. Every case uses fresh tenant ids, so a
   * host may leave it out and run the kit on a database that already holds rows.
   */
  reset?: () => Promise<void>
}

/** Options of a run. */
export interface UserDirectoryConformanceOptions {
  /**
   * Turn a case that needs an optional method of the directory into a failure instead of a skip. Defaults to
   * `false`. A missing `seedWithId` is not a missing method in this sense: the case that needs it is left out of the
   * list.
   */
  requireAll?: boolean
}

/** How one case ended. */
export type UserDirectoryCaseStatus = 'passed' | 'failed' | 'skipped'

/** The outcome of one case. */
export interface UserDirectoryCaseResult {
  /** The rule id, for example `write.role.last-admin`. */
  name: string
  /** How the case ended. */
  status: UserDirectoryCaseStatus
  /** The failure or the reason for the skip. */
  error?: string
}

/** The report of a run. */
export interface UserDirectoryConformanceReport {
  /** One result per case, in order. */
  results: UserDirectoryCaseResult[]
  /** How many cases passed. */
  passed: number
  /** How many cases failed. */
  failed: number
  /** How many cases were skipped because the adapter lacks an optional write. */
  skipped: number
}

/** One case, to run under the caller's own test runner. */
export interface UserDirectoryConformanceCase {
  /** The rule id. */
  name: string
  /**
   * Runs the case. Rejects when the rule is broken, and with a {@link UserDirectoryCaseSkipped}
   * when the adapter lacks an optional write and `requireAll` is off.
   */
  run: () => Promise<void>
}
