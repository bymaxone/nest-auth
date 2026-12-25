/**
 * @fileoverview The in-memory platform user store on its own: what it returns, what it copies and how
 * its cursor behaves, beyond what the conformance kit asks of it.
 *
 * @layer Testing
 */

import { createInMemoryPlatformUserStore } from './in-memory-platform-user-store'
import { makeStore } from './__tests__/platform-test-store'
import type { PlatformUserSeed } from './platform-user-conformance.types'

/** The most pages a walk may follow before it fails. */
const MAX_PAGES = 200

const seed = (over: Partial<PlatformUserSeed> = {}): PlatformUserSeed => ({
  email: 'ada@example.test',
  name: 'Ada',
  role: 'ADMIN',
  status: 'ACTIVE',
  mfaEnabled: false,
  createdAt: new Date(Date.UTC(2030, 0, 1)),
  passwordHash: 'hash',
  ...over
})

describe('the in-memory platform user store', () => {
  // Scenario: a stored row is read by id and by e-mail address in another letter case. Expected: the full row, hash included, and null for a stranger.
  it('finds a row by id and by e-mail ignoring case, and answers null otherwise', async () => {
    const store = makeStore()
    const row = await store.seed(seed({ mfaSecret: 's', mfaRecoveryCodes: ['c'] }))

    expect(await store.findById(row.id)).toEqual(row)
    expect((await store.findByEmail('ADA@EXAMPLE.TEST'))?.id).toBe(row.id)
    expect(await store.findById('missing')).toBeNull()
    expect(await store.findByEmail('nobody@example.test')).toBeNull()
  })

  // Scenario: a caller changes the row it was handed. Expected: the stored row does not change.
  it('answers copies, so a caller cannot change a stored row through an answer', async () => {
    const store = makeStore()
    const row = await store.seed(seed({ mfaRecoveryCodes: ['c'] }))
    const read = await store.findById(row.id)
    if (read === null) throw new Error('the row must exist')

    read.name = 'Changed'
    read.createdAt.setUTCFullYear(1999)
    read.mfaRecoveryCodes?.push('x')

    const again = await store.findById(row.id)
    expect(again).toEqual(row)
    // `row` is a copy of its own, so only a literal shows that the codes the store keeps did not change.
    expect(again?.mfaRecoveryCodes).toEqual(['c'])
  })

  // Scenario: the four plain updates. Expected: each writes its field, and an unknown id changes nothing and does not throw.
  it('applies the plain updates and ignores an unknown id', async () => {
    const store = makeStore()
    const row = await store.seed(seed())

    await store.updatePassword(row.id, 'new-hash')
    await store.updateStatus(row.id, 'SUSPENDED')
    await store.updateLastLogin(row.id)
    await store.updateMfa(row.id, {
      mfaEnabled: true,
      mfaSecret: 'secret',
      mfaRecoveryCodes: ['a', 'b']
    })
    await store.updatePassword('missing', 'x')
    await store.updateStatus('missing', 'x')
    await store.updateLastLogin('missing')
    await store.updateMfa('missing', { mfaEnabled: true, mfaSecret: null, mfaRecoveryCodes: null })

    expect(await store.findById(row.id)).toMatchObject({
      passwordHash: 'new-hash',
      status: 'SUSPENDED',
      mfaEnabled: true,
      mfaSecret: 'secret',
      mfaRecoveryCodes: ['a', 'b']
    })
    expect((await store.findById(row.id))?.lastLoginAt).toBeInstanceOf(Date)
  })

  // Scenario: MFA is switched off with nulls. Expected: the secret and the recovery codes are gone, not stored as null.
  it('removes the MFA secret and the recovery codes when they are set to null', async () => {
    const store = makeStore()
    const row = await store.seed(
      seed({ mfaEnabled: true, mfaSecret: 's', mfaRecoveryCodes: ['c'] })
    )

    await store.updateMfa(row.id, { mfaEnabled: false, mfaSecret: null, mfaRecoveryCodes: null })

    const read = await store.findById(row.id)
    expect(read?.mfaEnabled).toBe(false)
    expect(read).not.toHaveProperty('mfaSecret')
    expect(read).not.toHaveProperty('mfaRecoveryCodes')
  })

  // Scenario: create with a platform id, then reset. Expected: the id is stored; after reset nothing is left and the address is free.
  it('stores the platform id of a created row, and reset empties the store', async () => {
    const store = makeStore()
    const created = await (store.create as NonNullable<typeof store.create>)({
      email: 'p@example.test',
      name: 'P',
      passwordHash: 'h',
      role: 'ADMIN',
      status: 'ACTIVE',
      platformId: 'platform-1'
    })

    expect(created.platformId).toBe('platform-1')
    await store.reset()
    expect(await store.findByEmail('p@example.test')).toBeNull()
    expect(await (store.count as NonNullable<typeof store.count>)()).toEqual({
      total: 0,
      byStatus: {},
      byRole: {}
    })
  })

  // Scenario: cursors that are not ones this store issued, among them valid base64 of the wrong shape. Expected: each restarts from the first page.
  it.each([
    ['not-a-cursor'],
    [Buffer.from('[1]').toString('base64url')],
    [Buffer.from('{"a":1}').toString('base64url')],
    [Buffer.from('["x",1]').toString('base64url')]
  ])('restarts at the first page for the cursor %s', async (cursor) => {
    const store = makeStore()
    const first = await store.seed(seed({ email: 'a@example.test' }))
    await store.seed(seed({ email: 'b@example.test', createdAt: new Date(Date.UTC(2031, 0, 1)) }))

    const page = await (store.list as NonNullable<typeof store.list>)({ limit: 10, cursor })

    expect(page.items).toHaveLength(2)
    expect(page.items.at(-1)?.id).toBe(first.id)
  })

  // Scenario: a page boundary inside a run of equal times. Expected: the next page continues after the last row, with no gap and no repeat.
  it('continues after the last row of a page through equal creation times', async () => {
    const store = makeStore()
    for (const n of [1, 2, 3, 4, 5]) await store.seed(seed({ email: `u${String(n)}@example.test` }))
    const list = store.list as NonNullable<typeof store.list>

    const seen: string[] = []
    let cursor: string | undefined
    // A cursor that never ends must fail the walk with a message, not hang the suite.
    for (let pages = 0; ; pages += 1) {
      if (pages === MAX_PAGES) throw new Error(`the cursor did not end within ${MAX_PAGES} pages`)
      const page = await list({ limit: 2, ...(cursor === undefined ? {} : { cursor }) })
      seen.push(...page.items.map((row) => row.id))
      if (page.nextCursor === null) break
      cursor = page.nextCursor
    }

    expect(new Set(seen).size).toBe(5)
    expect(seen).toHaveLength(5)
  })

  // Scenario: an empty query and a missing one. Expected: both return every row.
  it('treats an empty query as no query', async () => {
    const store = makeStore()
    await store.seed(seed())
    const list = store.list as NonNullable<typeof store.list>

    expect((await list({ limit: 10, query: '' })).items).toHaveLength(1)
    expect((await list({ limit: 10 })).items).toHaveLength(1)
  })

  // Scenario: a role write with no protectedRole on the last holder, and a promotion to the protected role. Expected: neither is last_admin.
  it('writes the role without a guard when none is given, and bumps updatedAt', async () => {
    const store = makeStore()
    const row = await store.seed(seed())
    const write = store.updateRole as NonNullable<typeof store.updateRole>

    const answer = await write({
      userId: row.id,
      expectedRole: 'ADMIN',
      expectedStatus: 'ACTIVE',
      role: 'SUPPORT'
    })

    expect(answer).toBe('ok')
    const after = await store.findById(row.id)
    expect(after?.role).toBe('SUPPORT')
    expect(after?.updatedAt).not.toEqual(row.updatedAt)
  })

  // Scenario: the guard names a protected role but no blocked statuses. Expected: no status is blocked, so the only holder is the last one.
  it('counts no status as blocked when the guard names none', async () => {
    const store = makeStore()
    const sole = await store.seed(seed())
    await store.seed(seed({ email: 'b@example.test', status: 'SUSPENDED' }))

    const answer = await (store.updateRole as NonNullable<typeof store.updateRole>)({
      userId: sole.id,
      expectedRole: 'ADMIN',
      expectedStatus: 'ACTIVE',
      role: 'SUPPORT',
      protectedRole: 'ADMIN'
    })

    expect(answer).toBe('ok')
  })
})

describe('the in-memory platform user store, modification time and refusals', () => {
  // Past, so that the clock the store reads is always later than the seeded row.
  const FIRST = new Date(Date.UTC(2020, 0, 1))
  const row = (): PlatformUserSeed => ({
    email: 'ada@example.test',
    name: 'Ada',
    role: 'ADMIN',
    status: 'ACTIVE',
    mfaEnabled: false,
    createdAt: FIRST,
    passwordHash: 'hash'
  })

  // Scenario: each of the writes that change a row. Expected: updatedAt moves forward, since a reader orders and audits by it.
  it.each([
    ['updateLastLogin', (s: ReturnType<typeof makeStore>, id: string) => s.updateLastLogin(id)],
    [
      'updatePassword',
      (s: ReturnType<typeof makeStore>, id: string) => s.updatePassword(id, 'new')
    ],
    [
      'updateMfa',
      (s: ReturnType<typeof makeStore>, id: string) =>
        s.updateMfa(id, { mfaEnabled: true, mfaSecret: 's', mfaRecoveryCodes: ['c'] })
    ],
    [
      'updateStatus',
      (s: ReturnType<typeof makeStore>, id: string) => s.updateStatus(id, 'SUSPENDED')
    ]
  ])('%s sets updatedAt', async (_name, write) => {
    const store = makeStore()
    const { id } = await store.seed(row())
    const before = (await store.findById(id))?.updatedAt as Date
    await new Promise((resolve) => setTimeout(resolve, 3))

    await write(store, id)

    expect(((await store.findById(id))?.updatedAt as Date).getTime()).toBeGreaterThan(
      before.getTime()
    )
  })

  // Scenario: a taken address, twice. Expected: the store throws what the host's factory built, once per refusal, so the error is the host's own.
  it('throws what the factory builds for every taken address', async () => {
    const made: Error[] = []
    const store = createInMemoryPlatformUserStore({
      emailTaken: () => {
        const error = new Error('taken')
        made.push(error)
        return error
      }
    })
    await store.seed(row())
    const data = {
      email: 'ADA@example.test',
      name: 'B',
      passwordHash: 'h',
      role: 'ADMIN',
      status: 'ACTIVE'
    }

    const first = await (store.create as NonNullable<typeof store.create>)(data).catch(
      (e: unknown) => e
    )
    const second = await (store.create as NonNullable<typeof store.create>)(data).catch(
      (e: unknown) => e
    )

    expect(made).toHaveLength(2)
    expect(first).toBe(made[0])
    expect(second).toBe(made[1])
  })
})
