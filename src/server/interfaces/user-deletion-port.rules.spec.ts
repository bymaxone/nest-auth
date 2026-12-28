/**
 * @fileoverview Pins the compare-and-set rules written on `scheduleDeletion`,
 * `cancelScheduledDeletion` and `beginDeletion` against a store shaped like a database: state in a
 * map, and every guarded write decided and applied in one step.
 *
 * Each rule has one case. The case passes on the correct store and fails on a store with exactly
 * that rule broken, so a case that checks nothing shows up here instead of in a host's database.
 *
 * @layer Test
 */

import type {
  BeginUserDeletionOutcome,
  CancelScheduledDeletionOutcome,
  ScheduleUserDeletionOutcome
} from './user-repository.interface'

type Rule =
  | 'schedule.scope'
  | 'schedule.status'
  | 'schedule.first-date'
  | 'schedule.status-untouched'
  | 'schedule.one-winner'
  | 'schedule.date-before-status'
  | 'cancel.scope'
  | 'cancel.clears-date'
  | 'cancel.repeat'
  | 'cancel.begun'
  | 'cancel.vs-claim'
  | 'begin.scope'
  | 'begin.exact-date'
  | 'begin.date-kept'
  | 'begin.repeat'
  | 'begin.one-winner'
  | 'begin.after-cancel'
  | 'begin.claimed-other-date'

interface Row {
  id: string
  tenantId: string
  status: string
  deletionScheduledAt: Date | null | undefined
  deletionStartedAt: Date | null
}

const DUE = new Date('2027-01-10T00:00:00.000Z')
const LATER = new Date('2027-02-10T00:00:00.000Z')

/** The state every method of one store works on. */
interface StoreState {
  readonly rows: Map<string, Row>
  readonly broken: Rule | undefined
  /** The row a method acts on; a store that breaks `rule` ignores the tenant. */
  find(rule: Rule, tenantId: string, id: string): Row | undefined
}

type ScheduleParams = { id: string; tenantId: string; deleteAfter: Date; expectedStatus: string }
type CancelParams = { id: string; tenantId: string }
type BeginParams = { id: string; tenantId: string; expectedDeletionScheduledAt: Date }

async function scheduleOn(
  { broken, find }: StoreState,
  p: ScheduleParams
): Promise<ScheduleUserDeletionOutcome> {
  const row = find('schedule.scope', p.tenantId, p.id)
  if (!row) return 'not_found'
  const mismatch = row.status !== p.expectedStatus && broken !== 'schedule.status'
  if (mismatch && broken === 'schedule.date-before-status') return 'status_changed'
  if (row.deletionScheduledAt && broken !== 'schedule.first-date') return 'already_scheduled'
  if (mismatch) return 'status_changed'
  // A broken store yields between its check and its write, as a read-then-update does.
  if (broken === 'schedule.one-winner') await Promise.resolve()
  row.deletionScheduledAt = p.deleteAfter
  if (broken === 'schedule.status-untouched') row.status = 'pending_deletion'
  return 'scheduled'
}

async function cancelOn(
  { broken, find }: StoreState,
  p: CancelParams
): Promise<CancelScheduledDeletionOutcome> {
  const row = find('cancel.scope', p.tenantId, p.id)
  if (!row) return 'not_found'
  if (!row.deletionScheduledAt && broken !== 'cancel.repeat') return 'not_scheduled'
  if (row.deletionStartedAt && broken !== 'cancel.begun') return 'in_progress'
  if (broken === 'cancel.vs-claim') await Promise.resolve()
  row.deletionScheduledAt = broken === 'cancel.clears-date' ? undefined : null
  return 'cancelled'
}

async function beginOn(
  { broken, find }: StoreState,
  p: BeginParams
): Promise<BeginUserDeletionOutcome> {
  const row = find('begin.scope', p.tenantId, p.id)
  if (!row) return 'not_found'
  if (broken === 'begin.claimed-other-date' && row.deletionStartedAt) return 'already_begun'
  const date = row.deletionScheduledAt
  const matches =
    broken === 'begin.exact-date'
      ? date != null
      : date?.getTime() === p.expectedDeletionScheduledAt.getTime()
  if (!matches && !(broken === 'begin.after-cancel' && date == null)) return 'not_scheduled'
  if (row.deletionStartedAt && broken !== 'begin.repeat') return 'already_begun'
  if (broken === 'begin.one-winner') await Promise.resolve()
  row.deletionStartedAt = new Date()
  if (broken === 'begin.date-kept') row.deletionScheduledAt = null
  return 'begun'
}

/**
 * A store with the three deletion methods. `broken` names the one rule it violates; `undefined`
 * is the correct store.
 */
function createStore(broken?: Rule) {
  const rows = new Map<string, Row>()
  const key = (tenantId: string, id: string): string => JSON.stringify([tenantId, id])
  const state: StoreState = {
    rows,
    broken,
    find: (rule, tenantId, id) =>
      broken === rule
        ? [...rows.values()].find((row) => row.id === id)
        : rows.get(key(tenantId, id))
  }
  return {
    seed(tenantId: string, id: string, status = 'active'): void {
      rows.set(key(tenantId, id), {
        id,
        tenantId,
        status,
        deletionScheduledAt: null,
        deletionStartedAt: null
      })
    },
    read: (tenantId: string, id: string): Row | undefined => rows.get(key(tenantId, id)),
    scheduleDeletion: (p: ScheduleParams) => scheduleOn(state, p),
    cancelScheduledDeletion: (p: CancelParams) => cancelOn(state, p),
    beginDeletion: (p: BeginParams) => beginOn(state, p)
  }
}

type Store = ReturnType<typeof createStore>

const ref = { id: 'u1', tenantId: 't1' }
const other = { id: 'u1', tenantId: 't2' }
const schedule = (s: Store, over: object = {}) =>
  s.scheduleDeletion({ ...ref, deleteAfter: DUE, expectedStatus: 'active', ...over })
const begin = (s: Store, over: object = {}) =>
  s.beginDeletion({ ...ref, expectedDeletionScheduledAt: DUE, ...over })
const seeded = (broken?: Rule): Store => {
  const s = createStore(broken)
  s.seed('t1', 'u1')
  s.seed('t2', 'u1')
  return s
}

const CASES: Record<Rule, (broken?: Rule) => Promise<void>> = {
  'schedule.scope': async (b) => {
    const s = createStore(b)
    s.seed('t2', 'u1')
    expect(await schedule(s)).toBe('not_found')
    expect(s.read('t2', 'u1')?.deletionScheduledAt).toBeNull()
  },
  'schedule.status': async (b) => {
    const s = seeded(b)
    expect(await schedule(s, { expectedStatus: 'banned' })).toBe('status_changed')
    expect(s.read('t1', 'u1')?.deletionScheduledAt).toBeNull()
  },
  'schedule.first-date': async (b) => {
    const s = seeded(b)
    expect(await schedule(s)).toBe('scheduled')
    expect(await schedule(s, { deleteAfter: LATER })).toBe('already_scheduled')
    expect(s.read('t1', 'u1')?.deletionScheduledAt).toEqual(DUE)
  },
  'schedule.status-untouched': async (b) => {
    const s = seeded(b)
    await schedule(s)
    expect(s.read('t1', 'u1')?.status).toBe('active')
  },
  'schedule.one-winner': async (b) => {
    const s = seeded(b)
    const answers = await Promise.all([schedule(s), schedule(s, { deleteAfter: LATER })])
    expect(answers.filter((a) => a === 'scheduled')).toHaveLength(1)
    expect(answers.filter((a) => a === 'already_scheduled')).toHaveLength(1)
  },
  'schedule.date-before-status': async (b) => {
    const s = seeded(b)
    await schedule(s)
    expect(await schedule(s, { expectedStatus: 'banned' })).toBe('already_scheduled')
  },
  'cancel.scope': async (b) => {
    const s = createStore(b)
    s.seed('t1', 'u1')
    await schedule(s)
    expect(await s.cancelScheduledDeletion(other)).toBe('not_found')
    expect(s.read('t1', 'u1')?.deletionScheduledAt).toEqual(DUE)
  },
  'cancel.clears-date': async (b) => {
    const s = seeded(b)
    await schedule(s)
    expect(await s.cancelScheduledDeletion(ref)).toBe('cancelled')
    expect(s.read('t1', 'u1')?.deletionScheduledAt).toBeNull()
    expect(s.read('t1', 'u1')?.status).toBe('active')
  },
  'cancel.repeat': async (b) => {
    const s = seeded(b)
    await schedule(s)
    await s.cancelScheduledDeletion(ref)
    expect(await s.cancelScheduledDeletion(ref)).toBe('not_scheduled')
  },
  'cancel.begun': async (b) => {
    const s = seeded(b)
    await schedule(s)
    await begin(s)
    expect(await s.cancelScheduledDeletion(ref)).toBe('in_progress')
    expect(s.read('t1', 'u1')?.deletionScheduledAt).toEqual(DUE)
  },
  'cancel.vs-claim': async (b) => {
    const s = seeded(b)
    await schedule(s)
    const [cancelled, claimed] = await Promise.all([s.cancelScheduledDeletion(ref), begin(s)])
    expect(cancelled === 'cancelled' && claimed === 'begun').toBe(false)
  },
  'begin.scope': async (b) => {
    const s = createStore(b)
    s.seed('t1', 'u1')
    await schedule(s)
    expect(await s.beginDeletion({ ...other, expectedDeletionScheduledAt: DUE })).toBe('not_found')
    expect(s.read('t1', 'u1')?.deletionStartedAt).toBeNull()
  },
  'begin.exact-date': async (b) => {
    const s = seeded(b)
    await schedule(s)
    expect(await begin(s, { expectedDeletionScheduledAt: LATER })).toBe('not_scheduled')
    expect(s.read('t1', 'u1')?.deletionStartedAt).toBeNull()
  },
  'begin.date-kept': async (b) => {
    const s = seeded(b)
    await schedule(s)
    expect(await begin(s)).toBe('begun')
    expect(s.read('t1', 'u1')?.deletionScheduledAt).toEqual(DUE)
  },
  'begin.repeat': async (b) => {
    const s = seeded(b)
    await schedule(s)
    await begin(s)
    expect(await begin(s)).toBe('already_begun')
  },
  'begin.one-winner': async (b) => {
    const s = seeded(b)
    await schedule(s)
    const answers = await Promise.all([begin(s), begin(s)])
    expect(answers.filter((a) => a === 'begun')).toHaveLength(1)
    expect(answers.filter((a) => a === 'already_begun')).toHaveLength(1)
  },
  'begin.claimed-other-date': async (b) => {
    const s = seeded(b)
    await schedule(s)
    await begin(s)
    expect(await begin(s, { expectedDeletionScheduledAt: LATER })).toBe('not_scheduled')
  },
  'begin.after-cancel': async (b) => {
    const s = seeded(b)
    await schedule(s)
    await s.cancelScheduledDeletion(ref)
    expect(await begin(s)).toBe('not_scheduled')
    expect(s.read('t1', 'u1')?.deletionStartedAt).toBeNull()
  }
}

const RULES = Object.keys(CASES) as Rule[]

describe('user deletion port rules', () => {
  it.each(RULES)('%s holds on the correct store', async (rule) => {
    await expect(CASES[rule]()).resolves.toBeUndefined()
  })

  it.each(RULES)('%s fails on a store that breaks it', async (rule) => {
    await expect(CASES[rule](rule)).rejects.toThrow()
  })

  // Scenario: two rows whose tenant and user ids join to the same text when a slash is the
  // separator ('a/b' + 'c' and 'a' + 'b/c'). Expected: they stay two rows, so scheduling one
  // leaves the other untouched.
  it('keeps rows apart whose ids join to the same text', async () => {
    const s = createStore()
    s.seed('a/b', 'c')
    s.seed('a', 'b/c')

    expect(await schedule(s, { tenantId: 'a/b', id: 'c' })).toBe('scheduled')
    expect(s.read('a/b', 'c')?.deletionScheduledAt).toEqual(DUE)
    expect(s.read('a', 'b/c')?.deletionScheduledAt).toBeNull()
  })
})
