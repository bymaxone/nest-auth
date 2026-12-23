/**
 * @fileoverview The in-memory platform user store at its edges: cursors it did not issue, the order
 * of rows created at one instant, the keys a row carries, and the writes that change nothing.
 *
 * @layer Testing
 */

import { createInMemoryPlatformUserStore } from './in-memory-platform-user-store'
import type { PlatformUserSeed } from './platform-user-conformance.types'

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

const cursorOf = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url')

/** Three rows, one per day, and the store's list method. */
async function threeDays(): Promise<{
  ids: string[]
  list: NonNullable<ReturnType<typeof createInMemoryPlatformUserStore>['list']>
}> {
  const store = createInMemoryPlatformUserStore()
  const ids: string[] = []
  for (const day of [1, 2, 3]) {
    const row = await store.seed(
      seed({ email: `d${String(day)}@example.test`, createdAt: new Date(Date.UTC(2030, 0, day)) })
    )
    ids.push(row.id)
  }
  return { ids, list: store.list as NonNullable<typeof store.list> }
}

describe('the in-memory platform user store at its edges', () => {
  // Scenario: a cursor the store did not issue, one shape at a time. Expected: it counts as no cursor, so the first page comes back.
  it.each([
    ['three entries', (t: number, id: string) => [t, id, 'extra']],
    ['one entry', (t: number) => [t]],
    ['a time that is text', (t: number, id: string) => [String(t), id]],
    ['an id that is a number', (t: number) => [t, 7]],
    ['an object', (t: number, id: string) => ({ 0: t, 1: id })],
    ['null', () => null]
  ])('treats a cursor of %s as no cursor', async (_label, build) => {
    const { ids, list } = await threeDays()
    const newest = Date.UTC(2030, 0, 3)

    const page = await list({ limit: 1, cursor: cursorOf(build(newest, ids[2] as string)) })

    expect(page.items.map((row) => row.id)).toEqual([ids[2]])
  })

  // Scenario: a cursor that is not base64 of JSON. Expected: the first page.
  it('treats a cursor that does not decode as no cursor', async () => {
    const { ids, list } = await threeDays()

    const page = await list({ limit: 1, cursor: '%%%not-a-cursor' })

    expect(page.items.map((row) => row.id)).toEqual([ids[2]])
  })

  // Scenario: a cursor the store issued. Expected: the page after it, in a bounded walk that ends.
  it('walks to the end through its own cursors, one row at a time', async () => {
    const { ids, list } = await threeDays()
    const seen: string[] = []
    let cursor: string | undefined
    for (let step = 0; step < 6; step += 1) {
      const page = await list({ limit: 1, ...(cursor === undefined ? {} : { cursor }) })
      seen.push(...page.items.map((row) => row.id))
      if (page.nextCursor === null) break
      cursor = page.nextCursor
    }

    expect(seen).toEqual([ids[2], ids[1], ids[0]])
  })

  // Scenario: rows created at one instant. Expected: the larger id first, and a cursor resumes inside the run without repeating or skipping a row.
  it('orders equal creation times by descending id and resumes inside the run', async () => {
    const store = createInMemoryPlatformUserStore()
    const list = store.list as NonNullable<typeof store.list>
    for (const n of [1, 2, 3, 4]) await store.seed(seed({ email: `e${String(n)}@example.test` }))

    const all = await list({ limit: 10 })
    const ids = all.items.map((row) => row.id)
    const first = await list({ limit: 2 })
    const second = await list({ limit: 2, cursor: first.nextCursor as string })

    expect(ids).toEqual([...ids].sort().reverse())
    expect([...first.items, ...second.items].map((row) => row.id)).toEqual(ids)
    expect(second.nextCursor).toBeNull()
  })

  // Scenario: a cursor that names the oldest row. Expected: nothing is left after it, and the page has no next cursor.
  it('answers an empty last page after the oldest row', async () => {
    const { ids, list } = await threeDays()

    const page = await list({
      limit: 5,
      cursor: cursorOf([Date.UTC(2030, 0, 1), ids[0]])
    })

    expect(page).toEqual({ items: [], nextCursor: null })
  })

  // Scenario: rows without a platform id, without MFA secrets and without recovery codes. Expected: none of those keys exists, on the row a create or a seed answers and on the one a read answers.
  it('carries no key for a value it was not given', async () => {
    const store = createInMemoryPlatformUserStore()
    const seeded = await store.seed(seed())
    const create = store.create as NonNullable<typeof store.create>
    const created = await create({
      email: 'new@example.test',
      name: 'New',
      passwordHash: 'h',
      role: 'ADMIN',
      status: 'ACTIVE'
    })

    for (const row of [seeded, created, await store.findById(created.id)]) {
      const keys = Object.keys(row ?? {})
      expect(keys).not.toContain('platformId')
      expect(keys).not.toContain('mfaSecret')
      expect(keys).not.toContain('mfaRecoveryCodes')
    }
  })

  // Scenario: a seed with an MFA secret and recovery codes. Expected: both are stored, and the stored codes are a copy.
  it('stores the MFA secret and the recovery codes of a seed', async () => {
    const store = createInMemoryPlatformUserStore()
    const codes = ['c1', 'c2']
    const row = await store.seed(
      seed({ mfaEnabled: true, mfaSecret: 'sec', mfaRecoveryCodes: codes })
    )
    codes.push('c3')

    const read = await store.findById(row.id)

    expect(read?.mfaSecret).toBe('sec')
    expect(read?.mfaRecoveryCodes).toEqual(['c1', 'c2'])
  })

  // Scenario: the sole holder of the protected role is given that same role. Expected: ok, since nobody loses it.
  it('lets the last holder keep the protected role', async () => {
    const store = createInMemoryPlatformUserStore()
    const row = await store.seed(seed())
    const update = store.updateRole as NonNullable<typeof store.updateRole>

    const result = await update({
      userId: row.id,
      expectedRole: 'ADMIN',
      expectedStatus: 'ACTIVE',
      role: 'ADMIN',
      protectedRole: 'ADMIN',
      blockedStatuses: ['SUSPENDED']
    })

    expect(result).toBe('ok')
  })

  // Scenario: a guard that names no blocked status. Expected: no row counts as blocked, so a second holder in any status is a holder.
  it('counts no status as blocked when the guard names none, whatever the status is called', async () => {
    const store = createInMemoryPlatformUserStore()
    const row = await store.seed(seed())
    await store.seed(seed({ email: 'b@example.test', status: 'Stryker was here!' }))
    const update = store.updateRole as NonNullable<typeof store.updateRole>

    const result = await update({
      userId: row.id,
      expectedRole: 'ADMIN',
      expectedStatus: 'ACTIVE',
      role: 'SUPPORT',
      protectedRole: 'ADMIN'
    })

    expect(result).toBe('ok')
  })
})
