/**
 * @fileoverview The error-code reader of the platform user kit, over everything a `create` might throw.
 *
 * @layer Testing
 */

import { AUTH_ERROR_CODES } from '../server/errors/auth-error-codes'
import { AuthException } from '../server/errors/auth-exception'
import type {
  IPlatformUserRepository,
  ListPlatformUsersParams,
  SafeAuthPlatformUser
} from '../server/interfaces/platform-user-repository.interface'
import {
  codeOf,
  isListedInOrder,
  makePlatformKit,
  PlatformUserCaseSkipped,
  tieOrderIsSound
} from './platform-user-case-kit'
import type { PlatformUserPortAdapter, PlatformUserSeed } from './platform-user-conformance.types'

describe('the error code the platform user kit reads from a refusal', () => {
  it('reads the code of an AuthException', () => {
    expect(codeOf(new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS))).toBe(
      'auth.email_already_exists'
    )
  })

  // Scenario: a value that is no AuthException, or one whose body does not carry a code. Expected: undefined, never a throw.
  it.each([
    ['a string', 'taken'],
    ['null', null],
    ['an Error', new Error('taken')],
    ['a getResponse that is no function', { getResponse: 1 }],
    ['a body that is a string', { getResponse: () => 'taken' }],
    ['a body without error', { getResponse: () => ({}) }],
    ['an error that is a string', { getResponse: () => ({ error: 'taken' }) }],
    ['a code that is a number', { getResponse: () => ({ error: { code: 1 } }) }]
  ])('answers undefined for %s', (_name, thrown) => {
    expect(codeOf(thrown)).toBeUndefined()
  })

  // Scenario: `getResponse` takes no argument in NestJS. Expected: it is called with none, on the error itself.
  it('calls getResponse with no argument, on the error', () => {
    const calls: { count: number; self: unknown }[] = []
    const error = {
      getResponse(this: unknown, ...args: unknown[]) {
        calls.push({ count: args.length, self: this })
        return { error: { code: 'auth.x' } }
      }
    }

    expect(codeOf(error)).toBe('auth.x')
    expect(calls).toEqual([{ count: 0, self: error }])
  })
})

/** A repository with only the members a case reads; the rest are absent, as in an adapter without them. */
const repo = (members: Partial<IPlatformUserRepository>): IPlatformUserRepository =>
  members as IPlatformUserRepository

describe('the kit a platform user case is arranged with', () => {
  const seeds: PlatformUserSeed[] = []
  const adapter: PlatformUserPortAdapter = {
    repository: repo({}),
    seed: async (account) => {
      seeds.push(account)
      return {
        ...account,
        id: `id-${String(seeds.length)}`,
        lastLoginAt: null,
        updatedAt: account.createdAt
      }
    },
    vocabulary: { adminRole: 'A', memberRole: 'M', activeStatus: 'ON', blockedStatus: 'OFF' },
    reset: async () => undefined
  }

  // Scenario: three accounts seeded in a row. Expected: numbered names, created a second apart, with distinct e-mail addresses and hashes.
  it('seeds numbered accounts created a second apart', async () => {
    seeds.length = 0
    const kit = makePlatformKit(adapter, false)

    await kit.seed()
    await kit.seed({ name: 'Given' })
    await kit.seed()

    expect(seeds.map((s) => s.name)).toEqual(['Staff 1', 'Given', 'Staff 3'])
    expect(seeds.map((s) => s.createdAt.toISOString())).toEqual([
      '2030-01-01T00:00:01.000Z',
      '2030-01-01T00:00:02.000Z',
      '2030-01-01T00:00:03.000Z'
    ])
    expect(new Set(seeds.map((s) => s.email)).size).toBe(3)
    expect(seeds[0]?.email).toMatch(/^staff-.+@conformance\.test$/)
    expect(seeds[0]).toMatchObject({ role: 'M', status: 'ON', mfaEnabled: false })
    expect(seeds[0]?.passwordHash).toMatch(/^hash-/)
    expect(new Set(seeds.map((s) => s.passwordHash)).size).toBe(3)
  })

  // Scenario: an optional method the adapter lacks. Expected: a skip while requireAll is off, a failure naming the method when it is on.
  it.each(['list', 'count', 'create', 'roleWrite', 'statusWrite'] as const)(
    'skips or fails on a missing %s',
    (member) => {
      const method = {
        list: 'list',
        count: 'count',
        create: 'create',
        roleWrite: 'updateRole',
        statusWrite: 'updateStatusGuarded'
      }[member]

      expect(() => makePlatformKit(adapter, false)[member]()).toThrow(
        new PlatformUserCaseSkipped(method)
      )
      expect(() => makePlatformKit(adapter, true)[member]()).toThrow(
        `the adapter has no \`${method}\`, and requireAll is set`
      )
      expect(new PlatformUserCaseSkipped(method).message).toBe(`needs the optional \`${method}\``)
      expect(new PlatformUserCaseSkipped(method).name).toBe('PlatformUserCaseSkipped')
    }
  )

  // Scenario: a cursor that never ends, and one that ends on the last allowed page. Expected: the first fails naming the bound, the second collects every page.
  it('follows at most 200 pages', async () => {
    let calls = 0
    const paged = (last: number): PlatformUserPortAdapter => ({
      ...adapter,
      repository: repo({
        list: async () => {
          calls += 1
          return { items: [], nextCursor: calls >= last ? null : `c${String(calls)}` }
        }
      })
    })

    calls = 0
    await expect(makePlatformKit(paged(200), true).collect()).resolves.toEqual([])
    expect(calls).toBe(200)
    calls = 0
    await expect(makePlatformKit(paged(201), true).collect()).rejects.toThrow(
      'the cursor did not end within 200 pages'
    )
    expect(calls).toBe(200)
  })

  // Scenario: collect with a query. Expected: the filters and the limit reach the port, and the cursor follows.
  it('passes the query and the cursor to list', async () => {
    const seen: unknown[] = []
    const kit = makePlatformKit(
      {
        ...adapter,
        repository: repo({
          list: async (params: ListPlatformUsersParams) => {
            seen.push(params)
            return { items: [], nextCursor: seen.length === 1 ? 'next' : null }
          }
        })
      },
      true
    )

    await kit.collect({ query: 'q', limit: 5 })

    expect(seen).toEqual([
      { limit: 5, query: 'q' },
      { limit: 5, query: 'q', cursor: 'next' }
    ])
  })

  // Scenario: the admins of a store. Expected: the ids of the admin role outside the blocked status, sorted.
  it('lists the admins that are not blocked, sorted', async () => {
    const row = (id: string, role: string, status: string): SafeAuthPlatformUser => ({
      id,
      role,
      status,
      email: `${id}@x.test`,
      name: id,
      mfaEnabled: false,
      lastLoginAt: null,
      createdAt: new Date(0),
      updatedAt: new Date(0)
    })
    const kit = makePlatformKit(
      {
        ...adapter,
        repository: repo({
          list: async () => ({
            items: [
              row('b', 'A', 'ON'),
              row('c', 'A', 'OFF'),
              row('a', 'A', 'ON'),
              row('d', 'M', 'ON')
            ],
            nextCursor: null
          })
        })
      },
      true
    )

    expect(await kit.admins()).toEqual(['a', 'b'])
    await expect(kit.rowOf('zzz')).rejects.toThrow('list must return an account that was seeded')
    expect((await kit.rowOf('d')).id).toBe('d')
  })
})

const UUID_A = '00000000-0000-4000-8000-00000000000a'
const UUID_B = '00000000-0000-4000-8000-00000000000b'

describe('the order a tied group may be listed in', () => {
  // Scenario: ids written as numbers, listed 10 before 9. Expected: sound, as numbers; the same group is unsound under code units alone for UUIDs.
  it.each([
    ['one account', ['x'], true],
    ['lower-case UUIDs, larger first', [UUID_B, UUID_A], true],
    ['lower-case UUIDs, smaller first', [UUID_A, UUID_B], false],
    ['integers as numbers, 10 before 9', ['10', '9'], true],
    ['integers in ascending order', ['8', '9'], false],
    ['mixed-case ids under collation', ['b2', 'A1'], true],
    ['mixed-case ids against collation', ['A1', 'b2'], false],
    ['the same id twice is not out of order', ['b', 'b'], true],
    ['the same id twice under the language order alone', ['B', 'a', 'a'], false],
    ['equal numbers written alike are not descending', ['07', '7'], false],
    ['a number beside an id that is not one', ['10', 'x'], false],
    ['an id that only starts with digits', ['9', '10x'], true]
  ])('%s', (_name, ids, sound) => {
    expect(tieOrderIsSound(ids)).toBe(sound)
  })

  const row = (id: string, day: number): { id: string; createdAt: Date } => ({
    id,
    createdAt: new Date(Date.UTC(2030, 0, day))
  })
  const seeded = (...ids: string[]): Array<{ id: string }> => ids.map((id) => ({ id }))

  // Scenario: a listing that drops, repeats, reorders in time, or reorders a tie. Expected: only the complete, newest-first one is in order.
  it.each([
    ['complete and newest first', [row('b', 2), row('a', 1)], seeded('a', 'b'), true],
    ['a row missing', [row('b', 2)], seeded('a', 'b'), false],
    ['a row twice', [row('b', 2), row('b', 2)], seeded('a', 'b'), false],
    ['oldest first', [row('a', 1), row('b', 2)], seeded('a', 'b'), false],
    ['a tie in a sound order', [row(UUID_B, 1), row(UUID_A, 1)], seeded(UUID_A, UUID_B), true],
    ['a tie in an unsound order', [row(UUID_A, 1), row(UUID_B, 1)], seeded(UUID_A, UUID_B), false],
    [
      'one newer row after an older one among three',
      [row('c', 1), row('b', 2), row('a', 1)],
      seeded('a', 'b', 'c'),
      false
    ]
  ])('%s', (_name, listed, stored, expected) => {
    expect(isListedInOrder(listed, stored)).toBe(expected)
  })
})
