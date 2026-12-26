/**
 * @fileoverview The types of the platform user conformance kit: the adapter a host writes, the
 * options of a run and the report it returns.
 *
 * @layer Testing
 */

import type {
  AuthPlatformUser,
  IPlatformUserRepository
} from '../server/interfaces/platform-user-repository.interface'

/** The account the kit asks a host to store, so the cases can arrange state the port cannot write. */
export interface PlatformUserSeed {
  /** The e-mail address; unique ignoring letter case. */
  email: string
  /** The display name. */
  name: string
  /** The role value. */
  role: string
  /** The status value. */
  status: string
  /** Whether MFA is enabled. */
  mfaEnabled: boolean
  /** When the account was created; the list order is built on it. */
  createdAt: Date
  /** The password hash to store; the safe-projection case checks that no listed row carries it. */
  passwordHash: string
  /** Secret fields the safe-projection case seeds so a store that selects them has something to leak. */
  mfaSecret?: string
  /** See {@link PlatformUserSeed.mfaSecret}. */
  mfaRecoveryCodes?: string[]
}

/** The vocabulary the kit writes with; the port is generic over role and status values. */
export interface PlatformUserVocabulary {
  /** The role the platform must keep a holder of. */
  adminRole: string
  /** A role that is not the admin role. */
  memberRole: string
  /** A status that is not blocked. */
  activeStatus: string
  /**
   * A status the host counts as blocked; the spelling cases also pass it in another letter case. They
   * prove nothing for a status with no other letter case, such as `'42'` or `'ß'`, and pass on it.
   */
  blockedStatus: string
}

/** The adapter a host hands to the kit: its port, a way to store accounts, its vocabulary and a reset. */
export interface PlatformUserPortAdapter {
  /** The platform user port under test. */
  repository: IPlatformUserRepository
  /** Stores an account as given and returns the full row the store holds, with its id. */
  seed: (account: PlatformUserSeed) => Promise<AuthPlatformUser>
  /** The role and status values the kit may use. */
  vocabulary: PlatformUserVocabulary
  /**
   * An id no account holds, for the not-found cases. Defaults to a random UUID; set it when the host's ids
   * are not UUIDs, so a store that validates its id column does not refuse the lookup.
   */
  missingId?: string
  /**
   * Empties the platform users. Called before each case: platform accounts have no tenant, so a
   * case cannot isolate itself with a fresh one, and `count` and the last-admin rules read every row.
   * It deletes every platform user of the database it points at, so point the kit at a disposable one.
   */
  reset: () => Promise<void>
}

/** Options of a run. */
export interface PlatformUserConformanceOptions {
  /** Turn a case that needs an optional method into a failure instead of a skip. Defaults to `false`. */
  requireAll?: boolean
}

/** How one case ended. */
export type PlatformUserCaseStatus = 'passed' | 'failed' | 'skipped'

/** The outcome of one case. */
export interface PlatformUserCaseResult {
  /** The rule id, for example `write.role.last-admin`. */
  name: string
  /** How the case ended. */
  status: PlatformUserCaseStatus
  /** The failure or the reason for the skip. */
  error?: string
}

/** The report of a run. */
export interface PlatformUserConformanceReport {
  /** One result per case, in order. */
  results: PlatformUserCaseResult[]
  /** How many cases passed. */
  passed: number
  /** How many cases failed. */
  failed: number
  /** How many cases were skipped because the adapter lacks an optional method. */
  skipped: number
}

/** One case, to run under the caller's own test runner. */
export interface PlatformUserConformanceCase {
  /** The rule id. */
  name: string
  /** Runs the case. Rejects when the rule is broken, and with a {@link PlatformUserCaseSkipped} when the adapter lacks an optional method and `requireAll` is off. */
  run: () => Promise<void>
}
