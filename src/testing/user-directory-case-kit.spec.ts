/**
 * @fileoverview The kit a user directory case works through: how it seeds accounts and how it
 * follows a cursor, apart from the cases built on it.
 *
 * @layer Testing
 */

import { createInMemoryUserDirectoryStore } from './in-memory-user-directory-store'
import { makeDirectoryKit } from './user-directory-case-kit'

describe('user directory case kit', () => {
  it('seeds numbered accounts, each created a second after the last, with an address of its own', async () => {
    const kit = makeDirectoryKit(createInMemoryUserDirectoryStore().adapter, false)
    const tenantId = kit.freshTenant()

    const first = await kit.seed(tenantId)
    const second = await kit.seed(tenantId)

    expect([first.name, second.name]).toEqual(['User 1', 'User 2'])
    expect(first.createdAt.toISOString()).toBe('2030-01-01T00:00:01.000Z')
    expect(second.createdAt.toISOString()).toBe('2030-01-01T00:00:02.000Z')
    expect(first.email).toMatch(/^user-[0-9a-f-]{36}@conformance\.test$/)
    expect(second.email).not.toBe(first.email)
  })

  it('skips a seed under a given id when the adapter has no seedWithId', async () => {
    const { seedWithId: _seedWithId, ...adapter } = createInMemoryUserDirectoryStore().adapter
    const kit = makeDirectoryKit(adapter, false)

    await expect(kit.seedWithId(kit.freshTenant(), 'id-a')).rejects.toThrow(
      'needs the optional `seedWithId`'
    )
  })

  it('rejects a cursor that does not end, after exactly the pages it allows', async () => {
    const store = createInMemoryUserDirectoryStore()
    let calls = 0
    const directory = {
      ...store.directory,
      list: async (): Promise<{ items: never[]; nextCursor: string }> => {
        calls += 1
        return await Promise.resolve({ items: [], nextCursor: 'again' })
      }
    }
    const kit = makeDirectoryKit({ ...store.adapter, directory }, false)

    await expect(kit.collect({ tenantId: 't' })).rejects.toThrow(
      'the cursor did not end within 200 pages'
    )
    expect(calls).toBe(200)
  })
})
