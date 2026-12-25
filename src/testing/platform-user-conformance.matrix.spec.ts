/**
 * @fileoverview The matrix of the platform user port: each rule the port states, a plausible wrong store for
 * it, and the case that must reject that store; and the sound stores, with integer ids, mixed-case ids under a
 * language collation, UUIDs and a real delay, that every case must accept.
 *
 * Layer: unit. Goal: no wrong store in the table passes the case that names it, and no sound store fails.
 * Mocks: none; the stores are built from the reference store and `__tests__/broken-platform-store.ts`.
 *
 * @layer Testing
 */

import { brokenStore } from './__tests__/broken-platform-store'
import { MATRIX } from './__tests__/platform-matrix-rows'
import {
  buildPlatformUserStore,
  type InMemoryPlatformUserStore
} from './in-memory-platform-user-store'
import { runPlatformUserPortConformance } from './platform-user-conformance'
import type { PlatformUserPortAdapter } from './platform-user-conformance.types'
import { AUTH_ERROR_CODES } from '../server/errors/auth-error-codes'
import { AuthException } from '../server/errors/auth-exception'
import type { IPlatformUserRepository } from '../server/interfaces/platform-user-repository.interface'

const vocabulary = {
  adminRole: 'SUPER_ADMIN',
  memberRole: 'SUPPORT',
  activeStatus: 'ACTIVE',
  blockedStatus: 'SUSPENDED'
}

const adapterOf = (store: InMemoryPlatformUserStore): PlatformUserPortAdapter => ({
  repository: store,
  seed: store.seed,
  reset: store.reset,
  vocabulary
})

describe('the platform user port matrix', () => {
  it.each(MATRIX)('$failsIn rejects: $wrongStore', async ({ defects, failsIn }) => {
    const report = await runPlatformUserPortConformance(adapterOf(brokenStore(defects)), {
      requireAll: true
    })

    expect(report.results.find((r) => r.name === failsIn)?.status).toBe('failed')
  })

  // Control: the hand-written list, role, status and create methods in place and no defect. A wrong store
  // above fails for its defect only if this one passes every case.
  it('passes every case on the hand-written methods with no defect', async () => {
    const report = await runPlatformUserPortConformance(adapterOf(brokenStore(['handWritten'])), {
      requireAll: true
    })

    expect(report.results.filter((r) => r.status !== 'passed')).toEqual([])
  })

  // The shipped store is the other control.
  it('passes every case on the shipped store', async () => {
    const report = await runPlatformUserPortConformance(adapterOf(brokenStore([])), {
      requireAll: true
    })

    expect(report.results.filter((r) => r.status !== 'passed')).toEqual([])
  })
})

const emailTaken = (): Error => new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)

/** A store whose every call waits a real timer first, as one over a network does; each write is still atomic. */
function delayed(store: InMemoryPlatformUserStore): InMemoryPlatformUserStore {
  const wrapped = new Proxy(store, {
    get(target, name) {
      const member: unknown = Reflect.get(target, name)
      if (typeof member !== 'function') return member
      return async (...args: unknown[]): Promise<unknown> => {
        await new Promise((resolve) => setTimeout(resolve, 2))
        return Reflect.apply(member, target, args)
      }
    }
  })
  return wrapped
}

/** Ids that are integers from 8 on, so a tie holds 9 and 10, ordered as numbers. */
function integerStore(): InMemoryPlatformUserStore {
  let next = 8
  return buildPlatformUserStore(
    { emailTaken },
    { newId: () => String((next += 1)), compareIds: (a, b) => Number(a) - Number(b) }
  )
}

/** Ids that alternate letter case, ordered by the runtime's language collation. */
function mixedCaseStore(): InMemoryPlatformUserStore {
  let next = 0
  return buildPlatformUserStore(
    { emailTaken },
    {
      newId: () => `${next % 2 === 0 ? 'a' : 'B'}${String((next += 1))}`,
      compareIds: (a, b) => a.localeCompare(b)
    }
  )
}

describe('sound stores', () => {
  const stores: Array<[string, () => InMemoryPlatformUserStore]> = [
    ['integer ids ordered as numbers', integerStore],
    ['mixed-case ids under a language collation', mixedCaseStore],
    ['UUIDs', () => buildPlatformUserStore({ emailTaken }, defaultBehavior())],
    ['a real delay before every call', () => delayed(integerStore())]
  ]

  it.each(stores)('every case passes on a store with %s', async (_name, make) => {
    const report = await runPlatformUserPortConformance(adapterOf(make()), { requireAll: true })

    expect(report.results.filter((r) => r.status !== 'passed')).toEqual([])
  })

  it('accepts a host whose ids are not UUIDs through missingId', async () => {
    const store = integerStore()
    const strict: IPlatformUserRepository = {
      ...store,
      updateRole: async (p) =>
        /^\d+$/.test(p.userId)
          ? await (store.updateRole as NonNullable<typeof store.updateRole>)(p)
          : await Promise.reject(new Error('not an integer id'))
    }

    const report = await runPlatformUserPortConformance(
      { ...adapterOf(store), repository: strict, missingId: '999999' },
      { requireAll: true }
    )

    expect(report.results.filter((r) => r.status !== 'passed')).toEqual([])
  })
})

/** UUIDs and the byte order, as `createInMemoryPlatformUserStore` gives them. */
function defaultBehavior(): Parameters<typeof buildPlatformUserStore>[1] {
  return {
    newId: () => crypto.randomUUID(),
    compareIds: (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))
  }
}
