/**
 * @fileoverview An in-memory implementation of the three scheduled-deletion methods of the user
 * repository port, for tests and as a reference for what a host's transactional repository must answer.
 *
 * NOT FOR PRODUCTION: it keeps everything in process memory, loses it on restart and is not shared
 * between processes. Every write runs to completion without awaiting anything, so each call is
 * atomic with respect to the others, the property a host gets from one conditional statement or
 * a database transaction.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'

import type {
  AuthUser,
  BeginUserDeletionOutcome,
  BeginUserDeletionParams,
  CancelScheduledDeletionOutcome,
  ScheduleUserDeletionOutcome,
  ScheduleUserDeletionParams,
  TenantScopedUserRef
} from '../server/interfaces/user-repository.interface'
import type {
  UserDeletionPortAdapter,
  UserDeletionRepository,
  UserDeletionSeed
} from './user-deletion-conformance.types'

/** The repository, the handles a test uses around it, and the adapter the conformance kit takes. */
export interface InMemoryUserDeletionStore {
  /** The repository: `findById` and the three scheduled-deletion methods. */
  repository: Required<UserDeletionRepository>
  /** Stores an account with no deletion scheduled and returns the row. */
  seed: (account: UserDeletionSeed) => Promise<AuthUser>
  /** Stores an account under the given id; the same id may be held by two tenants. */
  seedWithId: (account: UserDeletionSeed, id: string) => Promise<AuthUser>
  /** Forgets every account. */
  reset: () => Promise<void>
  /** The adapter the conformance kit takes, over this store, with the statuses `active` and `suspended`. */
  adapter: UserDeletionPortAdapter
}

/** A copy of a date, or `null` for a column that is `null` or left out. */
const dup = (date: Date | null | undefined): Date | null =>
  date instanceof Date ? new Date(date.getTime()) : null

/** A row is never handed out: a caller changes the copy, and a date is copied with it. */
const copy = (row: AuthUser): AuthUser => ({
  ...row,
  lastLoginAt: dup(row.lastLoginAt),
  createdAt: new Date(row.createdAt.getTime()),
  deletionScheduledAt: dup(row.deletionScheduledAt),
  deletionStartedAt: dup(row.deletionStartedAt)
})

/** The key of a row: ids are unique only inside a tenant. */
const keyOf = (ref: TenantScopedUserRef): string => JSON.stringify([ref.tenantId, ref.id])

/** Whether two dates are the same instant, never the same object. */
const sameInstant = (a: Date | null | undefined, b: Date): boolean =>
  a instanceof Date && a.getTime() === b.getTime()

/** The row of a new account: nothing scheduled, both columns `null`. */
const rowOf = (account: UserDeletionSeed, id: string): AuthUser => ({
  id,
  tenantId: account.tenantId,
  email: `user-${id}@conformance.test`,
  name: 'User',
  passwordHash: null,
  role: 'member',
  status: account.status,
  emailVerified: true,
  mfaEnabled: false,
  lastLoginAt: null,
  createdAt: new Date(Date.UTC(2030, 0, 1)),
  deletionScheduledAt: null,
  deletionStartedAt: null
})

/** The write of `scheduleDeletion`, over the rows. */
function schedule(
  rows: Map<string, AuthUser>,
  p: ScheduleUserDeletionParams
): ScheduleUserDeletionOutcome {
  const row = rows.get(keyOf(p))
  if (row === undefined) return 'not_found'
  if (row.deletionScheduledAt instanceof Date) return 'already_scheduled'
  if (row.status !== p.expectedStatus) return 'status_changed'
  row.deletionScheduledAt = new Date(p.deleteAfter.getTime())
  return 'scheduled'
}

/** The write of `cancelScheduledDeletion`, over the rows. */
function cancel(
  rows: Map<string, AuthUser>,
  ref: TenantScopedUserRef
): CancelScheduledDeletionOutcome {
  const row = rows.get(keyOf(ref))
  if (row === undefined) return 'not_found'
  if (row.deletionStartedAt instanceof Date) return 'in_progress'
  if (!(row.deletionScheduledAt instanceof Date)) return 'not_scheduled'
  row.deletionScheduledAt = null
  return 'cancelled'
}

/** The write of `beginDeletion`, over the rows: the date is judged before the claim mark. */
function begin(rows: Map<string, AuthUser>, p: BeginUserDeletionParams): BeginUserDeletionOutcome {
  const row = rows.get(keyOf(p))
  if (row === undefined) return 'not_found'
  if (!sameInstant(row.deletionScheduledAt, p.expectedDeletionScheduledAt)) return 'not_scheduled'
  if (row.deletionStartedAt instanceof Date) return 'already_begun'
  row.deletionStartedAt = new Date()
  return 'begun'
}

/**
 * Creates the in-memory store of the scheduled-deletion methods.
 *
 * @returns The repository, the handles around it and the adapter for `runUserDeletionPortConformance`.
 * @example
 * const { adapter } = createInMemoryUserDeletionStore()
 * const report = await runUserDeletionPortConformance(adapter, { requireAll: true })
 */
export function createInMemoryUserDeletionStore(): InMemoryUserDeletionStore {
  const rows = new Map<string, AuthUser>()
  const seedWithId: InMemoryUserDeletionStore['seedWithId'] = async (account, id) => {
    const row = rowOf(account, id)
    rows.set(keyOf(row), row)
    return await Promise.resolve(copy(row))
  }
  const seed: InMemoryUserDeletionStore['seed'] = async (account) =>
    await seedWithId(account, randomUUID())
  const repository: InMemoryUserDeletionStore['repository'] = {
    findById: async (ref) => await Promise.resolve(copyOrNull(rows.get(keyOf(ref)))),
    scheduleDeletion: async (p) => await Promise.resolve(schedule(rows, p)),
    cancelScheduledDeletion: async (ref) => await Promise.resolve(cancel(rows, ref)),
    beginDeletion: async (p) => await Promise.resolve(begin(rows, p))
  }
  const reset = async (): Promise<void> => {
    rows.clear()
    await Promise.resolve()
  }
  return {
    repository,
    seed,
    seedWithId,
    reset,
    adapter: { repository, seed, seedWithId, reset, status: 'active', otherStatus: 'suspended' }
  }
}

/** A copy of the row, or `null` when there is none. */
function copyOrNull(row: AuthUser | undefined): AuthUser | null {
  return row === undefined ? null : copy(row)
}
