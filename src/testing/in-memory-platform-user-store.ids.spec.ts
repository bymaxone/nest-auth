/**
 * @fileoverview The listing order of the in-memory platform user store for ids that are not UUIDs.
 *
 * Layer: unit. Goal: the sort and the cursor share one order, so a walk over any ids shows every row once.
 * Mocks: `node:crypto` `randomUUID`, to hand the store the ids a case needs.
 *
 * @layer Testing
 */

const mockIds: string[] = []

jest.mock('node:crypto', () => ({
  ...jest.requireActual<typeof import('node:crypto')>('node:crypto'),
  randomUUID: (): string => mockIds.shift() ?? 'unset'
}))

import type { createInMemoryPlatformUserStore } from './in-memory-platform-user-store'
import { makeStore } from './__tests__/platform-test-store'
import type { PlatformUserSeed } from './platform-user-conformance.types'

const seed = (email: string): PlatformUserSeed => ({
  email,
  name: email,
  role: 'ADMIN',
  status: 'ACTIVE',
  mfaEnabled: false,
  createdAt: new Date(Date.UTC(2030, 0, 1)),
  passwordHash: 'hash'
})

describe('the in-memory platform user store with ids that are not UUIDs', () => {
  // Scenario: two rows created at the same instant, one id with a character in U+E000..U+FFFF and one above U+FFFF, read one row at a time.
  // Expected: UTF-16 order and UTF-8 order disagree on these two, yet the walk shows each row once, so the cursor filter uses the sort's order.
  it('walks every row once when the sort and the cursor see two ids in different orders', async () => {
    const store = makeStore()
    const list = store.list as NonNullable<typeof store.list>
    const ids = ['\uFFFD', '\u{1F600}']
    mockIds.push(...ids)
    for (const id of ids) await store.seed(seed(`${String(ids.indexOf(id))}@example.test`))

    const seen: string[] = []
    let cursor: string | undefined
    for (let page = 0; page < 5; page += 1) {
      const answer = await list({ limit: 1, ...(cursor === undefined ? {} : { cursor }) })
      seen.push(...answer.items.map((row) => row.id))
      if (answer.nextCursor === null) break
      cursor = answer.nextCursor
    }

    expect(seen).toEqual(['\u{1F600}', '\uFFFD'])
  })
})
