/**
 * @fileoverview What every user deletion conformance case is written with: the skip signal and the
 * kit that arranges fresh accounts and judges what a write left, through the adapter.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'

import type {
  BeginUserDeletionOutcome,
  CancelScheduledDeletionOutcome,
  ScheduleUserDeletionOutcome,
  TenantScopedUserRef
} from '../server/interfaces/user-repository.interface'
import { expectEqual, together } from './case-kit'
import type {
  UserDeletionPortAdapter,
  UserDeletionRepository
} from './user-deletion-conformance.types'

/**
 * Thrown by a case that needs a method the repository does not provide, while `requireAll` is off.
 * `runUserDeletionPortConformance` reports it as skipped.
 */
export class UserDeletionCaseSkipped extends Error {
  /** @param method - The method the case needs. */
  constructor(method: string) {
    super(`needs the optional \`${method}\``)
    this.name = 'UserDeletionCaseSkipped'
  }
}

/** An account the case arranged. */
export interface DeletionAccount extends TenantScopedUserRef {
  /** The status the row was seeded with. */
  status: string
}

/** What a row holds of the three fields a deletion write may touch, each as the instant or a marker. */
export interface DeletionStamp {
  status: string
  scheduled: string | null
  started: string | null
}

/** What a case works with: the adapter, fresh data, the three calls (each skipped when the method is missing) and the row as it reads. */
export interface DeletionKit {
  /** The adapter under test. */
  adapter: UserDeletionPortAdapter
  /** A tenant id no other case and no earlier run has used. */
  freshTenant: () => string
  /** Stores an account that has no deletion scheduled. */
  seed: (tenantId: string) => Promise<DeletionAccount>
  /** Stores an account in each tenant, under one id when the adapter has `seedWithId`; the first is the one a case acts on and the second the bystander. */
  seedPair: (tenantId: string, other: string) => Promise<[DeletionAccount, DeletionAccount]>
  /** Schedules the account for `at` over its own status and requires `scheduled`. */
  schedule: (account: DeletionAccount, at: Date) => Promise<void>
  /** Claims the account for the date and requires `begun`. */
  begin: (account: DeletionAccount, at: Date) => Promise<void>
  /** The answer of `scheduleDeletion`, or the skip. */
  scheduleAnswer: (
    ref: TenantScopedUserRef,
    at: Date,
    expectedStatus: string
  ) => Promise<ScheduleUserDeletionOutcome>
  /** The answer of `cancelScheduledDeletion`, or the skip. */
  cancelAnswer: (ref: TenantScopedUserRef) => Promise<CancelScheduledDeletionOutcome>
  /** The answer of `beginDeletion`, or the skip. */
  beginAnswer: (ref: TenantScopedUserRef, at: Date) => Promise<BeginUserDeletionOutcome>
  /** What the row holds now. The case fails when the row is gone. */
  stamp: (ref: TenantScopedUserRef) => Promise<DeletionStamp>
  /** Fails when the row is not what `before` says: nothing a refused call did may be visible. */
  expectUnchanged: (ref: TenantScopedUserRef, before: DeletionStamp, what: string) => Promise<void>
}

/** A column of a row as the case compares it: `null`, the instant, or `omitted` when the adapter left it out. */
function column(value: Date | null | undefined): string | null {
  if (value === undefined) return 'omitted'
  return value === null ? null : value.toISOString()
}

/** The optional method the repository has, or the skip (a failure under `requireAll`). */
function needMethod<T>(requireAll: boolean, method: string, found: T | undefined): T {
  if (found !== undefined) return found
  if (requireAll) throw new Error(`the repository has no \`${method}\`, and requireAll is set`)
  throw new UserDeletionCaseSkipped(method)
}

/** The three calls of the kit over a repository; a missing method skips the case, or fails it under `requireAll`. */
function callsOf(
  repository: UserDeletionRepository,
  requireAll: boolean
): Pick<DeletionKit, 'scheduleAnswer' | 'cancelAnswer' | 'beginAnswer'> {
  return {
    scheduleAnswer: async (ref, at, expectedStatus) =>
      await needMethod(
        requireAll,
        'scheduleDeletion',
        repository.scheduleDeletion?.bind(repository)
      )({ tenantId: ref.tenantId, id: ref.id, deleteAfter: at, expectedStatus }),
    cancelAnswer: async (ref) =>
      await needMethod(
        requireAll,
        'cancelScheduledDeletion',
        repository.cancelScheduledDeletion?.bind(repository)
      )({ tenantId: ref.tenantId, id: ref.id }),
    beginAnswer: async (ref, at) =>
      await needMethod(
        requireAll,
        'beginDeletion',
        repository.beginDeletion?.bind(repository)
      )({ tenantId: ref.tenantId, id: ref.id, expectedDeletionScheduledAt: at })
  }
}

/** What the row holds of the three fields a deletion write may touch. */
async function stampOf(
  repository: UserDeletionRepository,
  ref: TenantScopedUserRef
): Promise<DeletionStamp> {
  const row = await repository.findById({ tenantId: ref.tenantId, id: ref.id })
  if (row === null) throw new Error('findById must return the account that was seeded')
  return {
    status: row.status,
    scheduled: column(row.deletionScheduledAt),
    started: column(row.deletionStartedAt)
  }
}

/** Builds the kit of one case over the adapter. */
export function makeDeletionKit(
  adapter: UserDeletionPortAdapter,
  requireAll: boolean
): DeletionKit {
  const calls = callsOf(adapter.repository, requireAll)
  const stamp: DeletionKit['stamp'] = async (ref) => await stampOf(adapter.repository, ref)
  const seedIn = async (tenantId: string, id?: string): Promise<DeletionAccount> => {
    const account = { tenantId, status: adapter.status }
    const row =
      id !== undefined && adapter.seedWithId !== undefined
        ? await adapter.seedWithId(account, id)
        : await adapter.seed(account)
    return { id: row.id, tenantId, status: adapter.status }
  }
  return {
    ...calls,
    adapter,
    stamp,
    freshTenant: () => `conformance-${randomUUID()}`,
    seed: async (tenantId) => await seedIn(tenantId),
    seedPair: async (tenantId, other): Promise<[DeletionAccount, DeletionAccount]> => {
      const first = await seedIn(tenantId)
      return [first, await seedIn(other, first.id)]
    },
    schedule: async (account, at): Promise<void> => {
      const answer = await calls.scheduleAnswer(account, at, account.status)
      expectEqual(answer, 'scheduled', 'arranging a scheduled account must answer scheduled')
    },
    begin: async (account, at): Promise<void> => {
      const answer = await calls.beginAnswer(account, at)
      expectEqual(answer, 'begun', 'arranging a claimed account must answer begun')
    },
    expectUnchanged: async (ref, before, what): Promise<void> => {
      expectEqual(await stamp(ref), before, `${what}: the row must be unchanged`)
    }
  }
}

/** A case of the kit. */
export interface DeletionKitCase {
  name: string
  run: (kit: DeletionKit) => Promise<void>
}

/** The instant on day `n` of a fixed month, at a time of day that is not midnight, as a new object each time. */
export const dueDate = (n: number): Date => new Date(Date.UTC(2031, 0, n, 13, 27, 45))

/** Four operations started before any is awaited, so they race; their answers in the order given. */
export async function togetherFour<T>(start: (index: number) => Promise<T>): Promise<T[]> {
  const [first, second] = await together([
    together([start(0), start(1)]),
    together([start(2), start(3)])
  ])
  return [...first, ...second]
}
