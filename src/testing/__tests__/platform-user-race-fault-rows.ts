/**
 * @fileoverview Stores that break one rule of the concurrent-create, filtered-read and
 * blocked-status cases, or that answer correctly in an order the cases must accept. Each row names
 * the case it must fail, and the exact message, or `null` when the case must pass. Spec-only data,
 * replayed by `platform-user-conformance.messages.spec.ts`.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'
import { AUTH_ERROR_CODES } from '../../server/errors/auth-error-codes'
import { AuthException } from '../../server/errors/auth-exception'
import type { IPlatformUserRepository as Repository } from '../../server/interfaces/platform-user-repository.interface'
import { listedAs, stranger, type Fault, type FaultRow } from './platform-user-fault-rows'
import { locksOnlyTheRemovals, rechecksOnlyItsColumn } from './platform-user-stale-pair-stores'

type ListParams = Parameters<NonNullable<Repository['list']>>[0]
type Create = NonNullable<Repository['create']>

const SECRET = 'a listed row must not carry the value of a secret field'
const LOSERS = `the creates that lose the race must be refused with ${AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS}`

/** A `create` that answers through `through`, given the good one. */
const createdThrough =
  (through: (good: Create, data: Parameters<Create>[0]) => ReturnType<Create>): Fault =>
  (good) => ({
    create: async (data) => {
      if (good.create === undefined) throw new Error('the good store has no create')
      return await through(good.create.bind(good), data)
    }
  })

/** A store that folds every spelling but the ones `unfolded` names, which it keeps apart. */
const foldsExcept = (unfolded: (email: string) => boolean): Fault =>
  createdThrough(
    async (create, data) =>
      await create(
        unfolded(data.email) ? { ...data, email: `${randomUUID()}-${data.email}` } : data
      )
  )

/** A list that leaks `leak` of the stored row in the name of each row of a read `when` accepts. */
const leaksWhen =
  (
    when: (params: ListParams, statuses: string) => boolean,
    leak: (row: Record<string, unknown>) => unknown
  ): Fault =>
  (good, v) => {
    const through = listedAs((item, stored) => ({ ...item, name: leak({ ...stored }) }))(good, v)
    return {
      list: async (params) =>
        when(params, params.statuses?.join() ?? '')
          ? await through.list?.(params)
          : await good.list?.(params)
    } as Partial<Repository>
  }

const passwordHash = (row: Record<string, unknown>): unknown => row.passwordHash
const mfaSecret = (row: Record<string, unknown>): unknown => row.mfaSecret
const firstCode = (row: Record<string, unknown>): unknown =>
  Array.isArray(row.mfaRecoveryCodes) ? (row.mfaRecoveryCodes as unknown[])[0] : undefined

const filteredLeaks = (name: string, when: Parameters<typeof leaksWhen>[0]): FaultRow[] =>
  [passwordHash, mfaSecret, firstCode].map((leak) => ({
    name,
    why: `the secret ${leak.name} leaks on the read ${when.toString().slice(0, 40)}`,
    message: SECRET,
    fault: leaksWhen(when, leak)
  }))

/** A write whose first call waits a turn, so the second is applied first and the first is refused. */
const firstWriteWaits =
  (method: 'updateRole' | 'updateStatusGuarded'): Fault =>
  (good) => {
    let calls = 0
    return {
      [method]: async (p: never) => {
        calls += 1
        if (calls === 1) await new Promise((resolve) => setImmediate(resolve))
        return await (good[method] as (q: never) => Promise<string>)(p)
      }
    } as Partial<Repository>
  }

/** The write `p` asks for, without the last-holder check. */
const unguarded = ({
  protectedRole: _kept,
  ...rest
}: Parameters<NonNullable<Repository['updateStatusGuarded']>>[0]): Parameters<
  NonNullable<Repository['updateStatusGuarded']>
>[0] => rest

/** A status write that writes anyway when an admin sits in a later blocked status than the first. */
const countsLaterBlockedAdmin: Fault = (good) => ({
  updateStatusGuarded: async (p) => {
    const answer = await good.updateStatusGuarded?.(p)
    const later = (p.blockedStatuses ?? []).slice(1)
    if (answer !== 'last_admin' || later.length === 0) return answer ?? 'not_found'
    const page = await good.list?.({ statuses: later, limit: 100 })
    const holds = page?.items.some((item) => item.role === p.protectedRole) === true
    return holds ? ((await good.updateStatusGuarded?.(unguarded(p))) ?? 'not_found') : answer
  }
})

/** A list that answers the newest-last order whenever the page is the whole set. */
const wholeListReversed: Fault = (good) => ({
  list: async (params) => {
    const page = await good.list?.(params)
    if (page === undefined) throw new Error('the good store has no list')
    return params?.limit === 100 ? { ...page, items: [...page.items].reverse() } : page
  }
})

/** A list that repeats the first row of every page of the two-row reads of the query `staff`. */
const staffPagesRepeatARow: Fault = (good) => ({
  list: async (params) => {
    const page = await good.list?.(params)
    if (page === undefined) throw new Error('the good store has no list')
    const repeats = params?.query === 'staff' && params.limit === 2
    return repeats ? { ...page, items: [...page.items, ...page.items.slice(0, 1)] } : page
  }
})

/** A list that answers one row a page for the two-row reads of the query `staff`, whatever the limit. */
const staffPagesNarrowed: Fault = (good) => ({
  list: async (params) => {
    const page = await good.list?.(
      params?.query === 'staff' && params.limit === 2 ? { ...params, limit: 1 } : params
    )
    if (page === undefined) throw new Error('the good store has no list')
    return page
  }
})

const SPELLING =
  'of concurrent creates for one address in different letter cases exactly one must be stored'
const CREATE = 'write.create-concurrent-spellings'

export const raceFaultRows: readonly FaultRow[] = [
  {
    name: CREATE,
    why: 'the all-upper spelling is kept apart',
    message: SPELLING,
    fault: foldsExcept((email) => email === email.toUpperCase() && email !== email.toLowerCase())
  },
  {
    name: CREATE,
    why: 'the capitalised spelling is kept apart',
    message: SPELLING,
    fault: foldsExcept((email) => email !== email.toUpperCase() && email !== email.toLowerCase())
  },
  {
    name: CREATE,
    why: 'every create is stored under another address',
    message: SPELLING,
    fault: createdThrough(async (create, data) => await create({ ...data, email: stranger() }))
  },
  {
    name: CREATE,
    why: 'the first refusal is not a typed one',
    message: LOSERS,
    fault: (good, v) => {
      let refused = 0
      return createdThrough(async (create, data) => {
        try {
          return await create(data)
        } catch (error) {
          refused += 1
          if (refused === 1) throw new Error('untyped', { cause: error })
          throw error
        }
      })(good, v)
    }
  },
  {
    name: 'read.list-order-and-paging',
    why: 'the whole set is listed the other way round',
    message: 'the order must be the same with a limit of 100 as with small pages',
    fault: wholeListReversed
  },
  ...filteredLeaks('read.list-safe-when-filtered', (p, s) => p.query === 'staff' && s === ''),
  ...filteredLeaks(
    'read.list-safe-when-filtered',
    (p, s) => p.query === undefined && s === 'ACTIVE'
  ),
  ...filteredLeaks('read.list-safe-when-filtered', (p, s) => p.query === 'staff' && s === 'ACTIVE'),
  ...filteredLeaks(
    'read.list-safe-when-filtered',
    (p) => p.query === 'staff' && p.limit !== undefined && p.limit > 1
  ),
  ...filteredLeaks('read.list-safe-when-filtered', (_p, s) => s.includes('SUSPENDED')),
  {
    name: 'read.list-safe-when-filtered',
    why: 'a page of a filtered read repeats a row',
    message: 'a filtered read must return the accounts that match, one page at a time',
    fault: staffPagesRepeatARow
  },
  {
    name: 'read.list-safe-when-filtered',
    why: 'a filtered read answers more pages than the limit calls for, with every row once',
    message: 'a filtered read must return the accounts that match, one page at a time',
    fault: staffPagesNarrowed
  },
  {
    name: 'write.concurrent.one-account-demoted-twice',
    why: 'the first write is the one that loses',
    message: null,
    fault: firstWriteWaits('updateRole')
  },
  {
    name: 'write.concurrent.one-account-blocked-twice',
    why: 'the first write is the one that loses',
    message: null,
    fault: firstWriteWaits('updateStatusGuarded')
  },
  {
    name: 'write.concurrent.one-member-promoted-twice',
    why: 'the first write is the one that loses',
    message: null,
    fault: firstWriteWaits('updateRole')
  },
  {
    name: 'write.concurrent.one-account-unblocked-twice',
    why: 'the first write is the one that loses',
    message: null,
    fault: firstWriteWaits('updateStatusGuarded')
  },
  {
    name: 'write.concurrent.role-and-status-on-one-admin',
    why: 'the role write is the one that loses',
    message: null,
    fault: firstWriteWaits('updateRole')
  },
  {
    name: 'write.concurrent.role-and-status-on-one-admin',
    why: 'the status write is the one that loses',
    message: null,
    fault: firstWriteWaits('updateStatusGuarded')
  },
  {
    name: 'write.concurrent.one-member-promoted-twice',
    why: 'a promotion takes no lock and reads, compares, waits, writes',
    message:
      'two promotions that expect the same role and status must not both apply: one ok and one role_changed, got ok,ok',
    fault: locksOnlyTheRemovals
  },
  {
    name: 'write.concurrent.one-account-unblocked-twice',
    why: 'an unblock takes no lock and reads, compares, waits, writes',
    message:
      'two moves out of the blocked status that expect the same role and status must not both apply: one ok and one status_changed, got ok,ok',
    fault: locksOnlyTheRemovals
  },
  {
    name: 'write.concurrent.role-and-status-on-one-admin',
    why: 'both writes remove standing and are locked, so one loses',
    message: null,
    fault: locksOnlyTheRemovals
  },
  {
    name: 'write.concurrent.role-and-status-on-one-admin',
    why: 'each write re-checks only the column it writes',
    message:
      'a role write and a status write that expect the same role and status must not both apply: the loser answers its own stale value, ok,status_changed or role_changed,ok, got ok,ok',
    fault: rechecksOnlyItsColumn
  },
  {
    name: 'write.concurrent.one-member-promoted-twice',
    why: 'a repeated promotion is stopped by the role column',
    message: null,
    fault: rechecksOnlyItsColumn
  },
  {
    name: 'write.concurrent.one-account-unblocked-twice',
    why: 'a repeated unblock is stopped by the status column',
    message: null,
    fault: rechecksOnlyItsColumn
  },
  {
    name: 'write.status.every-blocked-status',
    why: 'an admin in a later blocked status counts as another holder',
    message:
      'every status in blockedStatuses is blocked, not only the first: an admin in the last one does not count as another holder',
    fault: countsLaterBlockedAdmin
  }
]
