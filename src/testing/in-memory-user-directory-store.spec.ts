/**
 * @fileoverview The in-memory user directory store, exercised directly: what it answers for each
 * port method, apart from the conformance kit that runs over it.
 *
 * @layer Testing
 */

import { createInMemoryUserDirectoryStore } from './in-memory-user-directory-store'
import type { UserDirectorySeed } from './user-directory-conformance.types'

const seedOf = (over: Partial<UserDirectorySeed> = {}): UserDirectorySeed => ({
  tenantId: 't1',
  email: 'a@x.test',
  name: 'Ada',
  role: 'member',
  status: 'active',
  emailVerified: true,
  mfaEnabled: false,
  createdAt: new Date('2030-01-01T00:00:00Z'),
  ...over
})

describe('in-memory user directory store', () => {
  it('returns copies, so a caller cannot change a stored account', async () => {
    const store = createInMemoryUserDirectoryStore()
    const seeded = await store.seed(seedOf())
    seeded.createdAt.setUTCFullYear(1999)
    const [row] = (await store.directory.list({ tenantId: 't1', limit: 10 })).items
    row?.createdAt.setUTCFullYear(1998)
    const [again] = (await store.directory.list({ tenantId: 't1', limit: 10 })).items

    expect(again?.createdAt.toISOString()).toBe('2030-01-01T00:00:00.000Z')
    expect(again?.lastLoginAt).toBeNull()
  })

  it('breaks a tie of createdAt by the larger id first, whatever the order of insertion', async () => {
    const store = createInMemoryUserDirectoryStore()
    const seeded = []
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) {
      seeded.push(await store.seed(seedOf({ email: `${n}@x.test` })))
    }
    const listed = (await store.directory.list({ tenantId: 't1', limit: 20 })).items.map(
      (r) => r.id
    )

    expect(listed).toEqual(
      seeded
        .map((r) => r.id)
        .sort()
        .reverse()
    )
  })

  it('keeps only the safe fields of a seed and a copy of its date', async () => {
    const store = createInMemoryUserDirectoryStore()
    const input = {
      ...seedOf({ createdAt: new Date(Date.UTC(2020, 0, 1)) }),
      passwordHash: 'fixture-secret'
    }

    const row = await store.seed(input)
    input.createdAt.setUTCFullYear(1999)
    const [listed] = (await store.directory.list({ tenantId: 't1', limit: 10 })).items

    expect(Object.keys(listed ?? {}).sort()).toEqual(Object.keys(row).sort())
    expect(Object.keys(row)).not.toContain('passwordHash')
    expect(listed?.createdAt.getUTCFullYear()).toBe(2020)
  })

  it('forgets every account on reset', async () => {
    const store = createInMemoryUserDirectoryStore()
    await store.seed(seedOf())
    await store.reset()

    expect((await store.directory.list({ tenantId: 't1', limit: 10 })).items).toEqual([])
    expect((await store.directory.count({ tenantId: 't1' })).total).toBe(0)
  })

  it('pages newest first and ends the cursor on the last page', async () => {
    const store = createInMemoryUserDirectoryStore()
    for (const day of [1, 2, 3]) {
      await store.seed(
        seedOf({ email: `${day}@x.test`, createdAt: new Date(Date.UTC(2030, 0, day)) })
      )
    }
    const first = await store.directory.list({ tenantId: 't1', limit: 2 })
    const second = await store.directory.list({
      tenantId: 't1',
      limit: 2,
      cursor: first.nextCursor ?? ''
    })

    expect(first.items.map((r) => r.email)).toEqual(['3@x.test', '2@x.test'])
    expect(second.items.map((r) => r.email)).toEqual(['1@x.test'])
    expect(second.nextCursor).toBeNull()
  })

  it('restarts from the first page for a cursor that is not a position of this tenant', async () => {
    const store = createInMemoryUserDirectoryStore()
    await store.seed(seedOf())
    await store.seed(seedOf({ tenantId: 't2' }))
    await store.seed(seedOf({ tenantId: 't2' }))
    const foreign = (await store.directory.list({ tenantId: 't2', limit: 1 })).nextCursor ?? ''
    const encode = (value: unknown): string =>
      Buffer.from(JSON.stringify(value)).toString('base64url')
    const cursors = [
      'not-base64-json',
      encode({}),
      encode(['t1', 1]),
      encode(['t1', 'x', 'id']),
      encode(['t1', 1, 2]),
      foreign
    ]

    for (const cursor of cursors) {
      const page = await store.directory.list({ tenantId: 't1', limit: 10, cursor })
      expect(page.items).toHaveLength(1)
    }
  })

  it('counts by status and role, and narrows by the text filter', async () => {
    const store = createInMemoryUserDirectoryStore()
    await store.seed(seedOf({ name: 'Ada', role: 'admin' }))
    await store.seed(
      seedOf({ name: 'Bob', status: 'suspended', emailVerified: false, mfaEnabled: true })
    )

    expect(await store.directory.count({ tenantId: 't1' })).toEqual({
      total: 2,
      byStatus: { active: 1, suspended: 1 },
      byRole: { admin: 1, member: 1 },
      emailUnverified: 1,
      mfaEnabled: 1
    })
    expect((await store.directory.count({ tenantId: 't1', query: 'bob' })).total).toBe(1)
  })

  it('answers not_found for an account of another tenant on both writes', async () => {
    const store = createInMemoryUserDirectoryStore()
    const row = await store.seed(seedOf())
    const write = {
      tenantId: 't2',
      userId: row.id,
      expectedRole: 'member',
      expectedStatus: 'active'
    }

    expect(await store.directory.updateRole?.({ ...write, role: 'admin' })).toBe('not_found')
    expect(await store.directory.updateStatusGuarded?.({ ...write, status: 'suspended' })).toBe(
      'not_found'
    )
  })

  it('answers not_found for an account of another tenant on the verified-flag write', async () => {
    const store = createInMemoryUserDirectoryStore()
    const row = await store.seed(seedOf({ emailVerified: true }))

    expect(
      await store.directory.updateEmailVerifiedGuarded?.({
        tenantId: 't2',
        userId: row.id,
        expectedEmailVerified: true,
        expectedRole: row.role,
        emailVerified: false
      })
    ).toBe('not_found')
  })

  it('answers role_changed and keeps the flag when the role is not the expected one', async () => {
    const store = createInMemoryUserDirectoryStore()
    const row = await store.seed(seedOf({ role: 'admin', emailVerified: true }))

    expect(
      await store.directory.updateEmailVerifiedGuarded?.({
        tenantId: 't1',
        userId: row.id,
        expectedEmailVerified: true,
        expectedRole: 'member',
        emailVerified: false
      })
    ).toBe('role_changed')
    expect(
      (await store.directory.list({ tenantId: 't1', limit: 10 })).items[0]?.emailVerified
    ).toBe(true)
  })

  it('writes without a last-holder check when no protected role is given', async () => {
    const store = createInMemoryUserDirectoryStore()
    const row = await store.seed(seedOf({ role: 'admin' }))
    const base = { tenantId: 't1', userId: row.id, expectedRole: 'admin', expectedStatus: 'active' }

    expect(await store.directory.updateStatusGuarded?.({ ...base, status: 'suspended' })).toBe('ok')
    expect(
      await store.directory.updateRole?.({ ...base, expectedStatus: 'suspended', role: 'member' })
    ).toBe('ok')
  })

  it('lets the last admin keep the protected role and change to a status that is not blocked', async () => {
    const store = createInMemoryUserDirectoryStore()
    const row = await store.seed(seedOf({ role: 'admin' }))
    const base = {
      tenantId: 't1',
      userId: row.id,
      expectedRole: 'admin',
      expectedStatus: 'active',
      protectedRole: 'admin',
      blockedStatuses: ['suspended']
    }

    expect(await store.directory.updateRole?.({ ...base, role: 'admin' })).toBe('ok')
    expect(await store.directory.updateStatusGuarded?.({ ...base, status: 'pending' })).toBe('ok')
  })

  it('does not count an admin of another tenant as a holder', async () => {
    const store = createInMemoryUserDirectoryStore()
    const row = await store.seed(seedOf({ role: 'admin' }))
    await store.seed(seedOf({ tenantId: 't2', role: 'admin' }))
    const answer = await store.directory.updateRole?.({
      tenantId: 't1',
      userId: row.id,
      expectedRole: 'admin',
      expectedStatus: 'active',
      role: 'member',
      protectedRole: 'admin',
      blockedStatuses: ['suspended']
    })

    expect(answer).toBe('last_admin')
  })

  it('counts a holder when no blocked status is given', async () => {
    const store = createInMemoryUserDirectoryStore()
    const row = await store.seed(seedOf({ role: 'admin' }))
    await store.seed(seedOf({ role: 'admin', status: 'suspended' }))
    const answer = await store.directory.updateRole?.({
      tenantId: 't1',
      userId: row.id,
      expectedRole: 'admin',
      expectedStatus: 'active',
      role: 'member',
      protectedRole: 'admin'
    })

    expect(answer).toBe('ok')
  })

  it('names its vocabulary admin, member, active and suspended', () => {
    const store = createInMemoryUserDirectoryStore()

    expect(store.adapter.vocabulary).toEqual({
      adminRole: 'admin',
      memberRole: 'member',
      activeStatus: 'active',
      blockedStatus: 'suspended'
    })
  })

  it.each([
    ['a JSON object', { a: 1 }],
    ['a JSON null', null],
    ['a JSON number', 7],
    ['a tenant that is not the caller', ['other', 1, 'x']],
    ['an instant that is not a number', ['t1', '1', 'x']],
    ['an id that is not text', ['t1', 1, 2]]
  ])('restarts from the first page on a cursor that is %s', async (_what, body) => {
    const store = createInMemoryUserDirectoryStore()
    await store.seed(seedOf({ createdAt: new Date(Date.UTC(2020, 0, 1)) }))
    const cursor = Buffer.from(JSON.stringify(body)).toString('base64url')

    const page = await store.directory.list({ tenantId: 't1', limit: 10, cursor })

    expect(page.items).toHaveLength(1)
  })

  it('resumes after the position of its own cursor, and not after a cursor of another tenant', async () => {
    const store = createInMemoryUserDirectoryStore()
    const newest = await store.seed(seedOf({ createdAt: new Date(Date.UTC(2030, 0, 1)) }))
    const oldest = await store.seed(seedOf({ createdAt: new Date(Date.UTC(2029, 0, 1)) }))
    await store.seed(seedOf({ tenantId: 't2', createdAt: new Date(Date.UTC(2020, 0, 1)) }))
    await store.seed(seedOf({ tenantId: 't2', createdAt: new Date(Date.UTC(2019, 0, 1)) }))
    const own = (await store.directory.list({ tenantId: 't1', limit: 1 })).nextCursor
    const foreign = (await store.directory.list({ tenantId: 't2', limit: 1 })).nextCursor

    const resumed = await store.directory.list({ tenantId: 't1', limit: 10, cursor: own ?? '' })
    const restarted = await store.directory.list({
      tenantId: 't1',
      limit: 10,
      cursor: foreign ?? ''
    })

    expect(resumed.items.map((r) => r.id)).toEqual([oldest.id])
    expect(restarted.items.map((r) => r.id)).toEqual([newest.id, oldest.id])
  })

  it('writes a role that is not the protected one without looking for another holder', async () => {
    const store = createInMemoryUserDirectoryStore()
    const user = await store.seed(seedOf())

    const answer = await store.directory.updateRole?.({
      tenantId: 't1',
      userId: user.id,
      expectedRole: 'member',
      expectedStatus: 'active',
      role: 'editor',
      protectedRole: 'admin',
      blockedStatuses: ['suspended']
    })

    expect(answer).toBe('ok')
  })

  it('blocks an account that does not hold the protected role without looking for another holder', async () => {
    const store = createInMemoryUserDirectoryStore()
    const user = await store.seed(seedOf())

    const answer = await store.directory.updateStatusGuarded?.({
      tenantId: 't1',
      userId: user.id,
      expectedStatus: 'active',
      expectedRole: 'member',
      status: 'suspended',
      protectedRole: 'admin',
      blockedStatuses: ['suspended']
    })

    expect(answer).toBe('ok')
  })

  it('lists across tenants, narrowed to the named ones, in pages of its own cursor', async () => {
    const store = createInMemoryUserDirectoryStore()
    const a = await store.seed(seedOf({ tenantId: 'a', createdAt: new Date('2030-01-03Z') }))
    const b = await store.seed(seedOf({ tenantId: 'b', createdAt: new Date('2030-01-02Z') }))
    await store.seed(seedOf({ tenantId: 'c', createdAt: new Date('2030-01-01Z') }))
    const list = store.directory.listAcrossTenants?.bind(store.directory)

    const first = await list?.({ tenantIds: ['a', 'b'], limit: 1 })
    const second = await list?.({
      tenantIds: ['a', 'b'],
      limit: 1,
      cursor: first?.nextCursor ?? ''
    })
    const every = await list?.({ limit: 10 })

    expect(first?.items.map((r) => r.id)).toEqual([a.id])
    expect(second?.items.map((r) => r.id)).toEqual([b.id])
    expect(second?.nextCursor).toBeNull()
    expect(every?.items.map((r) => r.tenantId)).toEqual(['a', 'b', 'c'])
  })

  it('does not resume an across-tenants list from the cursor of one tenant', async () => {
    const store = createInMemoryUserDirectoryStore()
    await store.seed(seedOf({ tenantId: 'a', createdAt: new Date('2030-01-02Z') }))
    await store.seed(seedOf({ tenantId: 'a', createdAt: new Date('2030-01-01Z') }))
    const cursor = (await store.directory.list({ tenantId: 'a', limit: 1 })).nextCursor ?? ''

    const page = await store.directory.listAcrossTenants?.({ limit: 10, cursor })

    expect(page?.items).toHaveLength(2)
  })

  it('counts across tenants with the text filter, and the tenants that hold a match', async () => {
    const store = createInMemoryUserDirectoryStore()
    await store.seed(seedOf({ tenantId: 'a', name: 'Match One', role: 'admin' }))
    await store.seed(seedOf({ tenantId: 'a', name: 'Match Two', mfaEnabled: true }))
    await store.seed(seedOf({ tenantId: 'b', name: 'Match Three', emailVerified: false }))
    await store.seed(seedOf({ tenantId: 'c', name: 'Other' }))

    const counted = await store.directory.countAcrossTenants?.({ query: 'match' })
    const all = await store.directory.countAcrossTenants?.({})

    expect(counted).toEqual({
      total: 3,
      byStatus: { active: 3 },
      byRole: { admin: 1, member: 2 },
      emailUnverified: 1,
      mfaEnabled: 1,
      tenants: 2
    })
    expect(all).toMatchObject({ total: 4, tenants: 3 })
  })

  it.each([
    ['the larger id inserted first', ['id-b', 'id-a']],
    ['the smaller id inserted first', ['id-a', 'id-b']]
  ])(
    'lists rows sharing an instant by the larger id first, whatever their tenant ids (%s)',
    async (_label, order) => {
      const store = createInMemoryUserDirectoryStore()
      for (const id of order) {
        await store.seedWithId(
          seedOf({ tenantId: id === 'id-a' ? 't9' : 't1', email: `${id}@x.test` }),
          id
        )
      }

      const page = await store.directory.listAcrossTenants?.({ tenantIds: ['t1', 't9'], limit: 10 })

      expect(page?.items.map((r) => `${r.tenantId}/${r.id}`)).toEqual(['t1/id-b', 't9/id-a'])
    }
  )

  describe('two tenants holding the same user id', () => {
    const ID = 'shared-id'
    const held = async () => {
      const store = createInMemoryUserDirectoryStore()
      for (const tenantId of ['t1', 't2']) {
        await store.seedWithId(seedOf({ tenantId, role: 'admin', emailVerified: true }), ID)
      }
      const read = async (tenantId: string) =>
        (await store.directory.list({ tenantId, limit: 10 })).items
      return { store, read }
    }
    const guard = { userId: ID, expectedRole: 'admin' }

    it('changes the role of the one tenant it is asked for', async () => {
      const { store, read } = await held()

      const answer = await store.directory.updateRole?.({
        ...guard,
        tenantId: 't2',
        expectedStatus: 'active',
        role: 'member'
      })

      expect(answer).toBe('ok')
      expect((await read('t1')).map((r) => r.role)).toEqual(['admin'])
      expect((await read('t2')).map((r) => r.role)).toEqual(['member'])
    })

    it('changes the status of the one tenant it is asked for', async () => {
      const { store, read } = await held()

      const answer = await store.directory.updateStatusGuarded?.({
        ...guard,
        tenantId: 't2',
        expectedStatus: 'active',
        status: 'suspended'
      })

      expect(answer).toBe('ok')
      expect((await read('t1')).map((r) => r.status)).toEqual(['active'])
      expect((await read('t2')).map((r) => r.status)).toEqual(['suspended'])
    })

    it('removes the account of the one tenant it is asked for', async () => {
      const { store, read } = await held()

      const answer = await store.directory.deleteGuarded?.({ ...guard, tenantId: 't2' })

      expect(answer).toBe('ok')
      expect((await read('t1')).map((r) => r.id)).toEqual([ID])
      expect(await read('t2')).toEqual([])
    })

    it('changes the verified flag of the one tenant it is asked for', async () => {
      const { store, read } = await held()

      const answer = await store.directory.updateEmailVerifiedGuarded?.({
        ...guard,
        tenantId: 't2',
        expectedEmailVerified: true,
        emailVerified: false
      })

      expect(answer).toBe('ok')
      expect((await read('t1')).map((r) => r.emailVerified)).toEqual([true])
      expect((await read('t2')).map((r) => r.emailVerified)).toEqual([false])
    })
  })
})
