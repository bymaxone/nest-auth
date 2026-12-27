/**
 * @fileoverview A scheduled-deletion repository that breaks exactly one rule of the port at a time, for
 * the kit's own specs. With no flag it is as correct as the shipped in-memory store.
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
} from '../../server/interfaces/user-repository.interface'
import type { UserDeletionPortAdapter } from '../user-deletion-conformance.types'

/** The rules a flag breaks; each flag is named for the behaviour it adds. */
export type Flaw =
  | 'scheduleWritesStatus'
  | 'scheduleIgnoresTenant'
  | 'scheduleIgnoresStatus'
  | 'scheduleOverwritesDate'
  | 'scheduleChecksStatusFirst'
  | 'scheduleClearsClaim'
  | 'scheduleNotFoundIsStatusChanged'
  | 'scheduleChecksThenWrites'
  | 'scheduleTruncatesToDay'
  | 'scheduleOmitsNull'
  | 'cancelNoop'
  | 'cancelWritesStatus'
  | 'cancelIgnoresTenant'
  | 'cancelRepeatCancelled'
  | 'cancelAfterClaim'
  | 'cancelNotFoundIsNotScheduled'
  | 'cancelOmitsDate'
  | 'cancelChecksThenWrites'
  | 'beginIgnoresTenant'
  | 'beginIgnoresDate'
  | 'beginComparesObjects'
  | 'beginRepeatBegun'
  | 'beginMarkFirst'
  | 'beginAfterCancel'
  | 'beginNotFoundIsNotScheduled'
  | 'beginChecksThenWrites'
  | 'beginClearsDate'
  | 'beginNoMark'
  | 'beginOmitsMark'
  | 'beginAcceptsEarlier'
  | 'beginAcceptsLater'
  | 'scheduleTouchesOtherTenant'
  | 'scheduleTouchesBystander'
  | 'scheduleTouchesOnRefusal'
  | 'cancelTouchesOtherTenant'
  | 'cancelTouchesBystander'
  | 'cancelTouchesOnRefusal'
  | 'cancelAnswersNotScheduled'
  | 'cancelRefusesBesideAScheduledRow'
  | 'cancelTouchesOnRepeat'
  | 'beginTouchesOtherTenant'
  | 'beginTouchesBystander'
  | 'beginTouchesOnRefusal'
  | 'beginTouchesOnEarlier'
  | 'beginTouchesOnUnscheduled'

/** The rows of a broken repository, by tenant and id. */
type Rows = Map<string, AuthUser>

/** Yields to the other calls once, the gap between a check and a write. */
const gate = async (): Promise<void> => await Promise.resolve()

const keyOf = (ref: TenantScopedUserRef): string => JSON.stringify([ref.tenantId, ref.id])

const set = (value: Date | null | undefined): boolean => value !== null && value !== undefined

/** The operation a call belongs to, which names the touch flaws. */
type Operation = 'schedule' | 'cancel' | 'begin'

/** Marks a row as changed, the one effect a touch flaw adds to a correct answer. */
const touch = (row: AuthUser): void => {
  row.status = 'touched'
}

/** The accounts a `cancelTouchesOnRepeat` store has already cancelled once. */
const cancelledOnce = new Set<string>()

/**
 * The effect of the touch flaws: the call answers as the port says and still changes a row it must
 * not: the same id in another tenant, or the row it refused.
 */
function touches(
  rows: Rows,
  flaw: Flaw | undefined,
  op: Operation,
  ref: TenantScopedUserRef,
  row: AuthUser | undefined,
  refused: boolean
): void {
  const others = [...rows.values()].filter((r) => r.id === ref.id && r.tenantId !== ref.tenantId)
  if (row === undefined && flaw === `${op}TouchesOtherTenant`) others.forEach(touch)
  if (row !== undefined && !refused && flaw === `${op}TouchesBystander`) others.forEach(touch)
  if (row !== undefined && refused && flaw === `${op}TouchesOnRefusal`) touch(row)
  if (op === 'cancel' && flaw === 'cancelTouchesOnRepeat' && row !== undefined) {
    const key = `${ref.tenantId}:${ref.id}`
    if (refused && cancelledOnce.has(key)) touch(row)
    if (!refused) cancelledOnce.add(key)
  }
}

/** The row a call acts on: the tenant's, or the first row with the id when the flaw ignores the tenant. */
function find(rows: Rows, ref: TenantScopedUserRef, ignoresTenant: boolean): AuthUser | undefined {
  if (!ignoresTenant) return rows.get(keyOf(ref))
  return [...rows.values()].find((row) => row.id === ref.id)
}

/** The answer of `scheduleDeletion` before the write, or `null` when the write goes ahead. */
function scheduleRefusal(
  flaw: Flaw | undefined,
  row: AuthUser | undefined,
  p: ScheduleUserDeletionParams
): ScheduleUserDeletionOutcome | null {
  if (row === undefined) {
    return flaw === 'scheduleNotFoundIsStatusChanged' ? 'status_changed' : 'not_found'
  }
  const stale = row.status !== p.expectedStatus && flaw !== 'scheduleIgnoresStatus'
  if (flaw === 'scheduleChecksStatusFirst' && stale) return 'status_changed'
  if (set(row.deletionScheduledAt) && flaw !== 'scheduleOverwritesDate') {
    if (!(flaw === 'scheduleClearsClaim' && set(row.deletionStartedAt))) return 'already_scheduled'
    row.deletionStartedAt = null
    return 'already_scheduled'
  }
  return stale ? 'status_changed' : null
}

function buildSchedule(rows: Rows, flaw: Flaw | undefined) {
  return async (p: ScheduleUserDeletionParams): Promise<ScheduleUserDeletionOutcome> => {
    const row = find(rows, p, flaw === 'scheduleIgnoresTenant')
    const refusal = scheduleRefusal(flaw, row, p)
    touches(rows, flaw, 'schedule', p, row, refusal !== null)
    if (flaw === 'scheduleChecksThenWrites') await gate()
    if (refusal !== null || row === undefined) return refusal ?? 'not_found'
    row.deletionScheduledAt =
      flaw === 'scheduleTruncatesToDay'
        ? new Date(p.deleteAfter.toISOString().slice(0, 10))
        : new Date(p.deleteAfter.getTime())
    if (flaw === 'scheduleWritesStatus') row.status = 'pending'
    return 'scheduled'
  }
}

/** The answer of `cancelScheduledDeletion` before the write, or `null` when the write goes ahead. */
function cancelRefusal(
  flaw: Flaw | undefined,
  row: AuthUser | undefined
): CancelScheduledDeletionOutcome | null {
  if (row === undefined) {
    return flaw === 'cancelNotFoundIsNotScheduled' ? 'not_scheduled' : 'not_found'
  }
  if (set(row.deletionStartedAt) && flaw !== 'cancelAfterClaim') return 'in_progress'
  if (!set(row.deletionScheduledAt)) return 'not_scheduled'
  return null
}

function buildCancel(rows: Rows, flaw: Flaw | undefined) {
  return async (ref: TenantScopedUserRef): Promise<CancelScheduledDeletionOutcome> => {
    const row = find(rows, ref, flaw === 'cancelIgnoresTenant')
    const refusal = cancelRefusal(flaw, row)
    touches(rows, flaw, 'cancel', ref, row, refusal !== null)
    if (flaw === 'cancelAnswersNotScheduled') return 'not_scheduled'
    if (flaw === 'cancelRefusesBesideAScheduledRow' && row !== undefined && refusal === null) {
      const beside = [...rows.values()].some(
        (r) => r.tenantId !== ref.tenantId && r.deletionScheduledAt != null
      )
      if (beside) return 'not_scheduled'
    }
    if (flaw === 'cancelChecksThenWrites') await gate()
    if (refusal !== null || row === undefined) {
      const repeat = flaw === 'cancelRepeatCancelled' && refusal === 'not_scheduled'
      return repeat ? 'cancelled' : (refusal ?? 'not_found')
    }
    if (flaw === 'cancelNoop') return 'cancelled'
    if (flaw === 'cancelOmitsDate') delete row.deletionScheduledAt
    else row.deletionScheduledAt = null
    if (flaw === 'cancelWritesStatus') row.status = 'pending'
    return 'cancelled'
  }
}

/** Whether the row's date is the one the claim names. */
function dateMatches(flaw: Flaw | undefined, row: AuthUser, p: BeginUserDeletionParams): boolean {
  if (flaw === 'beginIgnoresDate') return true
  const stored = row.deletionScheduledAt?.getTime()
  const given = p.expectedDeletionScheduledAt.getTime()
  if (stored !== undefined && flaw === 'beginAcceptsEarlier' && given <= stored) return true
  if (stored !== undefined && flaw === 'beginAcceptsLater' && given >= stored) return true
  if (flaw === 'beginAfterCancel' && !set(row.deletionScheduledAt)) return true
  if (flaw === 'beginComparesObjects')
    return row.deletionScheduledAt === p.expectedDeletionScheduledAt
  return row.deletionScheduledAt?.getTime() === p.expectedDeletionScheduledAt.getTime()
}

/** The answer of `beginDeletion` before the write, or `null` when the write goes ahead. */
function beginRefusal(
  flaw: Flaw | undefined,
  row: AuthUser | undefined,
  p: BeginUserDeletionParams
): BeginUserDeletionOutcome | null {
  if (row === undefined)
    return flaw === 'beginNotFoundIsNotScheduled' ? 'not_scheduled' : 'not_found'
  const begun = set(row.deletionStartedAt) && flaw !== 'beginRepeatBegun'
  if (flaw === 'beginMarkFirst' && begun) return 'already_begun'
  if (!dateMatches(flaw, row, p)) return 'not_scheduled'
  return begun ? 'already_begun' : null
}

/** The two touch flaws that depend on why a claim was refused. */
function touchesBegin(
  flaw: Flaw | undefined,
  row: AuthUser | undefined,
  p: BeginUserDeletionParams,
  refusal: BeginUserDeletionOutcome | null
): void {
  if (row === undefined || refusal !== 'not_scheduled') return
  const stored = row.deletionScheduledAt?.getTime()
  const earlier = stored !== undefined && p.expectedDeletionScheduledAt.getTime() < stored
  if (flaw === 'beginTouchesOnEarlier' && earlier) touch(row)
  if (flaw === 'beginTouchesOnUnscheduled' && stored === undefined) touch(row)
}

function buildBegin(rows: Rows, flaw: Flaw | undefined) {
  return async (p: BeginUserDeletionParams): Promise<BeginUserDeletionOutcome> => {
    const row = find(rows, p, flaw === 'beginIgnoresTenant')
    const refusal = beginRefusal(flaw, row, p)
    touches(rows, flaw, 'begin', p, row, refusal !== null)
    touchesBegin(flaw, row, p, refusal)
    if (flaw === 'beginChecksThenWrites') await gate()
    if (refusal !== null || row === undefined) return refusal ?? 'not_found'
    if (flaw === 'beginOmitsMark') delete row.deletionStartedAt
    else if (flaw !== 'beginNoMark') row.deletionStartedAt = new Date()
    if (flaw === 'beginClearsDate') row.deletionScheduledAt = null
    return 'begun'
  }
}

/** A copy of a row; the column of an unscheduled row is left out under `scheduleOmitsNull`. */
function present(row: AuthUser | undefined, flaw: Flaw | undefined): AuthUser | null {
  if (row === undefined) return null
  const out = { ...row }
  if (flaw === 'scheduleOmitsNull' && !set(out.deletionScheduledAt)) delete out.deletionScheduledAt
  return out
}

/** `scheduleDeletion` that throws on an expected status the enum column cannot hold. */
function enumOnly(
  call: (p: ScheduleUserDeletionParams) => Promise<ScheduleUserDeletionOutcome>,
  enumColumn: boolean
): (p: ScheduleUserDeletionParams) => Promise<ScheduleUserDeletionOutcome> {
  return async (p) => {
    if (enumColumn && !ENUM.includes(p.expectedStatus)) {
      throw new Error(`invalid input value for enum: "${p.expectedStatus}"`)
    }
    return await call(p)
  }
}

/** The statuses of the enum column `enumColumn` models. */
const ENUM = ['active', 'suspended']

/**
 * An adapter over a repository that follows the port, except for the one rule `flaw` breaks.
 *
 * @param flaw - The rule to break, or none for the correct repository.
 * @param enumColumn - Make the status column an enum: a status outside it throws, as a database does.
 * @returns The adapter.
 */
export function brokenAdapter(flaw?: Flaw, enumColumn = false): UserDeletionPortAdapter {
  const rows: Rows = new Map()
  const seedWithId = async (
    account: { tenantId: string; status: string },
    id: string
  ): Promise<AuthUser> => {
    const row: AuthUser = {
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
      createdAt: new Date(0),
      deletionScheduledAt: null,
      deletionStartedAt: null
    }
    rows.set(keyOf(row), row)
    return await Promise.resolve({ ...row })
  }
  return {
    repository: {
      findById: async (ref) => await Promise.resolve(present(rows.get(keyOf(ref)), flaw)),
      scheduleDeletion: enumOnly(buildSchedule(rows, flaw), enumColumn),
      cancelScheduledDeletion: buildCancel(rows, flaw),
      beginDeletion: buildBegin(rows, flaw)
    },
    seed: async (account) => await seedWithId(account, randomUUID()),
    seedWithId,
    status: 'active',
    otherStatus: 'suspended'
  }
}
