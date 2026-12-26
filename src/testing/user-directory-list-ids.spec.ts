/**
 * @fileoverview The ids the across-tenants list case asks an adapter to store, when the adapter can store a chosen id.
 *
 * @layer Testing
 */

import { createInMemoryUserDirectoryStore } from './in-memory-user-directory-store'
import { userDirectoryPortConformanceCases } from './user-directory-conformance'

describe('read.across-tenants-list on an adapter that stores a chosen id', () => {
  it('seeds the four accounts with ids that grow as the account gets older, and never through seed', async () => {
    // Arrange
    const { adapter } = createInMemoryUserDirectoryStore()
    const chosen: { id: string; at: number }[] = []
    const seedWithId = jest.fn(
      async (...args: Parameters<NonNullable<typeof adapter.seedWithId>>) => {
        const [account, id] = args
        chosen.push({ id, at: (account.createdAt as Date).getTime() })
        return await (adapter.seedWithId as NonNullable<typeof adapter.seedWithId>)(...args)
      }
    )
    const seed = jest.fn(adapter.seed)
    const found = userDirectoryPortConformanceCases(
      { ...adapter, seed, seedWithId },
      { requireAll: true }
    ).find((c) => c.name === 'read.across-tenants-list')

    // Act
    await found?.run()

    // Assert
    const oldestFirst = [...chosen].sort((a, b) => a.at - b.at).map((c) => c.id)
    expect(chosen).toHaveLength(4)
    expect(oldestFirst).toEqual([...oldestFirst].sort().reverse())
    expect(seed).not.toHaveBeenCalled()
  })
})
