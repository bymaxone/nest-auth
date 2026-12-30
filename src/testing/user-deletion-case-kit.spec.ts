/**
 * @fileoverview The kit a user deletion case works through: how it arranges accounts and reads
 * what a write left.
 *
 * @layer Testing
 */

import { createInMemoryUserDeletionStore } from './in-memory-user-deletion-store'
import { makeDeletionKit, UserDeletionCaseSkipped } from './user-deletion-case-kit'
import { runUserDeletionPortConformance } from './user-deletion-conformance'

describe('user deletion case kit', () => {
  it('reads a column the repository left out as the word omitted, so a case sees it is not null', async () => {
    const { adapter } = createInMemoryUserDeletionStore()
    const repository = {
      ...adapter.repository,
      findById: async (ref: { tenantId: string; id: string }) => {
        const row = await adapter.repository.findById(ref)
        if (row === null) return null
        const { deletionScheduledAt: _left, ...rest } = row
        return rest
      }
    }
    const kit = makeDeletionKit({ ...adapter, repository }, false)
    const account = await kit.seed(kit.freshTenant())

    expect(await kit.stamp(account)).toMatchObject({ scheduled: 'omitted', started: null })
  })

  it('fails when the account that was seeded cannot be read back', async () => {
    const { adapter } = createInMemoryUserDeletionStore()
    const kit = makeDeletionKit(
      {
        ...adapter,
        repository: { ...adapter.repository, findById: async () => await Promise.resolve(null) }
      },
      false
    )
    const account = await kit.seed(kit.freshTenant())

    await expect(kit.stamp(account)).rejects.toThrow(
      'findById must return the account that was seeded'
    )
  })

  it('seeds the bystander under another id when the adapter has no seedWithId', async () => {
    const { seedWithId: _left, ...adapter } = createInMemoryUserDeletionStore().adapter
    const kit = makeDeletionKit(adapter, false)

    const [mine, bystander] = await kit.seedPair(kit.freshTenant(), kit.freshTenant())

    expect(bystander.id).not.toBe(mine.id)
  })

  it('seeds both accounts under one id when the adapter has seedWithId', async () => {
    const kit = makeDeletionKit(createInMemoryUserDeletionStore().adapter, false)

    const [mine, bystander] = await kit.seedPair(kit.freshTenant(), kit.freshTenant())

    expect(bystander.id).toBe(mine.id)
  })

  it('reports a rejection that is not an Error by its text', async () => {
    const { adapter } = createInMemoryUserDeletionStore()
    const repository = {
      ...adapter.repository,
      findById: async () => await Promise.reject('plain text')
    }

    const report = await runUserDeletionPortConformance({ ...adapter, repository })

    expect(report.results.find((r) => r.status === 'failed')?.error).toBe('plain text')
  })

  it('names a skipped case after the method it needs', () => {
    const skipped = new UserDeletionCaseSkipped('beginDeletion')

    expect(skipped).toMatchObject({
      name: 'UserDeletionCaseSkipped',
      message: 'needs the optional `beginDeletion`'
    })
  })
})
