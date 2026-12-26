/**
 * @fileoverview The platform user kit run against the in-memory store, against adapters that lack an
 * optional method, and against stores each broken in one way: every case must fail, by name, on the
 * store that breaks its rule.
 *
 * @layer Testing
 */

import {
  locksOnlyTheRemovals,
  rechecksOnlyItsColumn
} from './__tests__/platform-user-stale-pair-stores'
import { AUTH_ERROR_CODES } from '../server/errors/auth-error-codes'
import { AuthException } from '../server/errors/auth-exception'
import type { IPlatformUserRepository } from '../server/interfaces/platform-user-repository.interface'
import type { createInMemoryPlatformUserStore } from './in-memory-platform-user-store'
import { MATRIX } from './__tests__/platform-matrix-rows'
import { makeStore } from './__tests__/platform-test-store'
import {
  platformUserConformanceCaseNames,
  platformUserPortConformanceCases,
  runPlatformUserPortConformance
} from './platform-user-conformance'
import type {
  PlatformUserPortAdapter,
  PlatformUserVocabulary
} from './platform-user-conformance.types'

const vocabulary: PlatformUserVocabulary = {
  adminRole: 'SUPER_ADMIN',
  memberRole: 'SUPPORT',
  activeStatus: 'ACTIVE',
  blockedStatus: 'SUSPENDED'
}

type Store = ReturnType<typeof createInMemoryPlatformUserStore>

/** An adapter over a store whose port is replaced by `repository`. */
const adapterOf = (store: Store, repository: IPlatformUserRepository): PlatformUserPortAdapter => ({
  repository,
  seed: store.seed,
  reset: store.reset,
  vocabulary
})

/** A store whose port is changed by `change`, which receives the good port. */
function broken(
  change: (good: Store) => Partial<IPlatformUserRepository>
): PlatformUserPortAdapter {
  const store = makeStore()
  return adapterOf(store, { ...store, ...change(store) })
}

const tick = async (): Promise<void> => {
  await Promise.resolve()
}

/** The admins outside a blocked status, other than `userId`, read through the port's own list. */
async function otherAdmins(good: Store, userId: string): Promise<number> {
  const page = await (good.list as NonNullable<Store['list']>)({ limit: 100 })
  return page.items.filter(
    (row) => row.id !== userId && row.role === vocabulary.adminRole && row.status !== 'SUSPENDED'
  ).length
}

/** What a store that compares statuses letter for letter would take from a guard: only the exact spelling. */
const exactSpellingOnly = (blocked: readonly string[] | undefined): string[] =>
  (blocked ?? []).filter((s) => s === vocabulary.blockedStatus)

/** The one defect each case must catch, as a change to the good port. */
const FAULTS: Record<string, (good: Store) => Partial<IPlatformUserRepository>> = {
  'write.concurrent.one-member-promoted-twice': (good) => locksOnlyTheRemovals(good, vocabulary),
  'write.concurrent.one-account-unblocked-twice': (good) => locksOnlyTheRemovals(good, vocabulary),
  'write.concurrent.role-and-status-on-one-admin': (good) =>
    rechecksOnlyItsColumn(good, vocabulary),
  'read.list-safe-projection': (good) => ({
    list: async (p) => {
      const page = await (good.list as NonNullable<Store['list']>)(p)
      const full = await Promise.all(page.items.map(async (row) => await good.findById(row.id)))
      return { ...page, items: full.flatMap((row) => (row === null ? [] : [row])) }
    }
  }),
  'read.list-order-and-paging': (good) => ({
    list: async (p) => {
      const page = await (good.list as NonNullable<Store['list']>)(p)
      return { ...page, items: [...page.items].reverse() }
    }
  }),
  'read.list-limit-bounds': (good) => ({
    list: async (p) =>
      await (good.list as NonNullable<Store['list']>)({ ...p, limit: Math.min(p.limit, 2) })
  }),
  'read.list-filters': (good) => ({
    list: async (p) => {
      const { query: _query, ...rest } = p
      return await (good.list as NonNullable<Store['list']>)(rest)
    }
  }),
  'read.list-cursor-restarts': (good) => ({
    list: async (p) => {
      const page = await (good.list as NonNullable<Store['list']>)(p)
      return p.cursor === 'not-a-cursor' ? { items: [], nextCursor: null } : page
    }
  }),
  'read.count-tallies': (good) => ({
    count: async () => {
      const counts = await (good.count as NonNullable<Store['count']>)()
      return { ...counts, byRole: {} }
    }
  }),
  'write.create-ok': (good) => ({
    create: async (d) => {
      const row = await (good.create as NonNullable<Store['create']>)(d)
      return { ...row, mfaEnabled: true }
    }
  }),
  'write.create-duplicate': (good) => ({
    create: async (d) => {
      if ((await good.findByEmail(d.email)) !== null) throw new Error('taken')
      return await (good.create as NonNullable<Store['create']>)(d)
    }
  }),
  'write.create-concurrent': (good) => ({
    create: async (d) => {
      const taken = (await good.findByEmail(d.email)) !== null
      await tick()
      if (taken) throw new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
      return await (good.create as NonNullable<Store['create']>)({
        ...d,
        email: `${String(Math.random())}${d.email}`
      })
    }
  }),
  'write.role.ok-and-not-found': (good) => ({
    updateRole: async (p) =>
      p.userId !== (await good.findById(p.userId))?.id
        ? 'ok'
        : await (good.updateRole as NonNullable<Store['updateRole']>)(p)
  }),
  'write.role.pair-compare': (good) => ({
    updateRole: async (p) => {
      const row = await good.findById(p.userId)
      return await (good.updateRole as NonNullable<Store['updateRole']>)({
        ...p,
        expectedStatus: row?.status ?? p.expectedStatus
      })
    }
  }),
  'write.role.last-admin': (good) => ({
    updateRole: async (p) =>
      await (good.updateRole as NonNullable<Store['updateRole']>)({
        ...p,
        blockedStatuses: []
      })
  }),
  'write.role.blocked-sole-holder': (good) => ({
    updateRole: async (p) => {
      const row = await good.findById(p.userId)
      const { protectedRole: _protected, ...unguarded } = p
      return await (good.updateRole as NonNullable<Store['updateRole']>)(
        row?.status === vocabulary.blockedStatus ? unguarded : p
      )
    }
  }),
  'write.status.ok-and-not-found': (good) => ({
    updateStatusGuarded: async (p) =>
      p.userId !== (await good.findById(p.userId))?.id
        ? 'ok'
        : await (good.updateStatusGuarded as NonNullable<Store['updateStatusGuarded']>)(p)
  }),
  'write.status.pair-compare': (good) => ({
    updateStatusGuarded: async (p) => {
      const row = await good.findById(p.userId)
      return await (good.updateStatusGuarded as NonNullable<Store['updateStatusGuarded']>)({
        ...p,
        expectedRole: row?.role ?? p.expectedRole
      })
    }
  }),
  'write.status.last-admin': (good) => ({
    updateStatusGuarded: async (p) =>
      await (good.updateStatusGuarded as NonNullable<Store['updateStatusGuarded']>)({
        ...p,
        blockedStatuses: []
      })
  }),
  'write.status.blocked-sole-holder': (good) => ({
    updateStatusGuarded: async (p) => {
      const row = await good.findById(p.userId)
      const { protectedRole: _protected, ...unguarded } = p
      return await (good.updateStatusGuarded as NonNullable<Store['updateStatusGuarded']>)(
        row?.status === vocabulary.blockedStatus ? unguarded : p
      )
    }
  }),
  'write.concurrent.two-demotions-keep-an-admin': (good) => ({
    updateRole: async (p) => {
      if ((await otherAdmins(good, p.userId)) === 0) return 'last_admin'
      await tick()
      const { protectedRole: _protected, ...unguarded } = p
      return await (good.updateRole as NonNullable<Store['updateRole']>)(unguarded)
    }
  }),
  'write.concurrent.two-blocks-keep-an-admin': (good) => ({
    updateStatusGuarded: async (p) => {
      if ((await otherAdmins(good, p.userId)) === 0) return 'last_admin'
      await tick()
      const { protectedRole: _protected, ...unguarded } = p
      return await (good.updateStatusGuarded as NonNullable<Store['updateStatusGuarded']>)(
        unguarded
      )
    }
  }),
  'write.role.spelling-other-holder': (good) => ({
    updateRole: async (p) =>
      await (good.updateRole as NonNullable<Store['updateRole']>)({
        ...p,
        blockedStatuses: exactSpellingOnly(p.blockedStatuses)
      })
  }),
  'write.status.spelling-written': (good) => ({
    updateStatusGuarded: async (p) =>
      await (good.updateStatusGuarded as NonNullable<Store['updateStatusGuarded']>)({
        ...p,
        blockedStatuses: exactSpellingOnly(p.blockedStatuses)
      })
  }),
  'write.status.spelling-other-holder': (good) => ({
    updateStatusGuarded: async (p) =>
      await (good.updateStatusGuarded as NonNullable<Store['updateStatusGuarded']>)({
        ...p,
        blockedStatuses: exactSpellingOnly(p.blockedStatuses)
      })
  })
}

describe('platform user conformance kit', () => {
  it('passes every case on the in-memory store, with requireAll', async () => {
    const store = makeStore()

    const report = await runPlatformUserPortConformance(adapterOf(store, store), {
      requireAll: true
    })

    expect(report.results.filter((r) => r.status !== 'passed')).toEqual([])
    expect(report.results.map((r) => r.name)).toEqual([...platformUserConformanceCaseNames])
    expect(report).toMatchObject({
      passed: platformUserConformanceCaseNames.length,
      failed: 0,
      skipped: 0
    })
  })

  it('has a broken store for every case', () => {
    // The cases about concurrency and ordering need a store that owns its rows; the matrix spec holds those.
    const covered = [...Object.keys(FAULTS), ...MATRIX.map((row) => row.failsIn)]
    expect([...new Set(covered)].sort()).toEqual([...platformUserConformanceCaseNames].sort())
  })

  it.each(Object.entries(FAULTS))(
    'fails %s on a store that breaks its rule',
    async (name, change) => {
      const report = await runPlatformUserPortConformance(broken(change))

      expect(report.results.find((r) => r.name === name)?.status).toBe('failed')
    }
  )

  it('skips the cases of every optional method an adapter lacks, and fails them under requireAll', async () => {
    const store = makeStore()
    const {
      list: _l,
      count: _c,
      create: _cr,
      updateRole: _r,
      updateStatusGuarded: _s,
      ...bare
    } = store
    const adapter = adapterOf(store, bare)

    const report = await runPlatformUserPortConformance(adapter)
    const strict = await runPlatformUserPortConformance(adapter, { requireAll: true })

    expect(report).toMatchObject({
      failed: 0,
      passed: 0,
      skipped: platformUserConformanceCaseNames.length
    })
    expect(strict.skipped).toBe(0)
    expect(strict.failed).toBe(platformUserConformanceCaseNames.length)
  })

  it('empties the store before each case', async () => {
    const store = makeStore()
    const reset = jest.spyOn(store, 'reset')

    for (const c of platformUserPortConformanceCases(adapterOf(store, store))) await c.run()

    expect(reset).toHaveBeenCalledTimes(platformUserConformanceCaseNames.length)
  })

  // Scenario: a case whose rule is broken throws something that is not an Error, and a cursor that never ends.
  // Expected: the first is reported as failed with its text, the second ends the walk with a message instead of hanging.
  it('reports a thrown non-Error and stops a cursor that never ends', async () => {
    const endless = broken((good) => ({
      list: async (p) => {
        const page = await (good.list as NonNullable<Store['list']>)(p)
        return { ...page, nextCursor: 'again' }
      }
    }))
    const thrown = broken(() => ({ count: () => Promise.reject('plain text') }))

    const walked = await runPlatformUserPortConformance(endless)
    const counted = await runPlatformUserPortConformance(thrown)

    expect(walked.results.find((r) => r.name === 'read.list-safe-projection')).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('did not end') as unknown
    })
    expect(counted.results.find((r) => r.name === 'read.count-tallies')).toMatchObject({
      status: 'failed',
      error: 'plain text'
    })
  })

  // Scenario: a host whose vocabulary is lower case. Expected: the spelling cases respell it in upper case and the store still passes.
  it('passes on a store with a lower-case vocabulary', async () => {
    const store = makeStore()
    const lower: PlatformUserVocabulary = {
      adminRole: 'admin',
      memberRole: 'member',
      activeStatus: 'active',
      blockedStatus: 'suspended'
    }

    const report = await runPlatformUserPortConformance(
      { repository: store, seed: store.seed, reset: store.reset, vocabulary: lower },
      { requireAll: true }
    )

    expect(report.results.filter((r) => r.status !== 'passed')).toEqual([])
  })

  // Scenario: a blocked status whose upper-case spelling is not equal to it ignoring letter case ('straße' -> 'STRASSE').
  // Expected: the spelling cases leave it as it is, and a correct store passes them.
  it('passes on a store whose blocked status has no other spelling equal to it', async () => {
    const store = makeStore()
    const sharp: PlatformUserVocabulary = { ...vocabulary, blockedStatus: 'straße' }

    const report = await runPlatformUserPortConformance(
      { repository: store, seed: store.seed, reset: store.reset, vocabulary: sharp },
      { requireAll: true }
    )

    expect(report.results.filter((r) => r.status !== 'passed')).toEqual([])
  })
})
