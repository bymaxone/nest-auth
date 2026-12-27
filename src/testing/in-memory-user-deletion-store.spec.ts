/**
 * @fileoverview The in-memory scheduled-deletion store: what it hands out and what it holds apart.
 *
 * @layer Testing
 */

import { createInMemoryUserDeletionStore } from './in-memory-user-deletion-store'

describe('in-memory user deletion store', () => {
  it('answers null for an id the tenant does not hold', async () => {
    const { repository } = createInMemoryUserDeletionStore()

    expect(await repository.findById({ tenantId: 't', id: 'missing' })).toBeNull()
  })

  it('hands out copies, so a caller cannot change a stored date', async () => {
    const { repository, seed } = createInMemoryUserDeletionStore()
    const account = await seed({ tenantId: 't', status: 'active' })
    await repository.scheduleDeletion({
      tenantId: 't',
      id: account.id,
      deleteAfter: new Date(1000),
      expectedStatus: 'active'
    })

    const first = await repository.findById({ tenantId: 't', id: account.id })
    first?.deletionScheduledAt?.setTime(0)
    const second = await repository.findById({ tenantId: 't', id: account.id })

    expect(second?.deletionScheduledAt?.getTime()).toBe(1000)
  })

  it('stores the date it is given as a copy', async () => {
    const { repository, seed } = createInMemoryUserDeletionStore()
    const account = await seed({ tenantId: 't', status: 'active' })
    const given = new Date(2000)
    await repository.scheduleDeletion({
      tenantId: 't',
      id: account.id,
      deleteAfter: given,
      expectedStatus: 'active'
    })

    given.setTime(0)

    expect(
      (await repository.findById({ tenantId: 't', id: account.id }))?.deletionScheduledAt?.getTime()
    ).toBe(2000)
  })

  it('holds one id in two tenants as two accounts, and forgets all on reset', async () => {
    const { repository, seedWithId, reset } = createInMemoryUserDeletionStore()
    await seedWithId({ tenantId: 'a', status: 'active' }, 'same')
    await seedWithId({ tenantId: 'b', status: 'suspended' }, 'same')

    expect((await repository.findById({ tenantId: 'b', id: 'same' }))?.status).toBe('suspended')
    await reset()
    expect(await repository.findById({ tenantId: 'a', id: 'same' })).toBeNull()
  })

  it('seeds a complete account row of the status asked for', async () => {
    const { repository, seedWithId } = createInMemoryUserDeletionStore()
    await seedWithId({ tenantId: 't', status: 'suspended' }, 'u1')

    expect(await repository.findById({ tenantId: 't', id: 'u1' })).toEqual({
      id: 'u1',
      tenantId: 't',
      email: 'user-u1@conformance.test',
      name: 'User',
      passwordHash: null,
      role: 'member',
      status: 'suspended',
      emailVerified: true,
      mfaEnabled: false,
      lastLoginAt: null,
      createdAt: new Date(Date.UTC(2030, 0, 1)),
      deletionScheduledAt: null,
      deletionStartedAt: null
    })
  })

  it('offers an adapter over its own repository with two distinct statuses', () => {
    const { repository, seed, seedWithId, reset, adapter } = createInMemoryUserDeletionStore()

    expect(adapter).toEqual({
      repository,
      seed,
      seedWithId,
      reset,
      status: 'active',
      otherStatus: 'suspended'
    })
  })
})
