/**
 * @fileoverview Tests for `readTenantAccounts`: batching, the in-flight bound, and the tenant filter.
 *
 * @layer Test
 */

import type { IUserRepository, SafeAuthUser } from '../interfaces/user-repository.interface'
import { MAX_IN_FLIGHT } from './bounded-all'
import { MAX_IDS_PER_BATCH, readTenantAccounts } from './workspace-accounts'

function account(id: string, tenantId = 't1'): SafeAuthUser {
  return { id, tenantId, name: `Name ${id}` } as SafeAuthUser
}

function ids(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `u${index}`)
}

describe('readTenantAccounts', () => {
  // Scenario: no id. Expected: an empty map and no read. Why: a batch query built with `IN ()` fails.
  it('reads nothing for no id', async () => {
    const findManyByIds = jest.fn()
    const findById = jest.fn()

    const found = await readTenantAccounts({ findById, findManyByIds } as never, 't1', [])

    expect(found.size).toBe(0)
    expect(findManyByIds).not.toHaveBeenCalled()
    expect(findById).not.toHaveBeenCalled()
  })

  // Scenario: no id and no batch read. Expected: an empty map and no read. Why: the fallback maps over
  // the ids, so none means no call to the store.
  it('reads nothing for no id when the host has no batch read', async () => {
    const findById = jest.fn()

    const found = await readTenantAccounts({ findById } as never, 't1', [])

    expect(found.size).toBe(0)
    expect(findById).not.toHaveBeenCalled()
  })

  // Scenario: 250 distinct ids, with repeats. Expected: 3 calls of at most 100, each id once.
  it('batches distinct ids in groups of at most 100, scoped to the tenant', async () => {
    const findManyByIds = jest.fn(({ ids: asked }: { ids: string[]; tenantId: string }) =>
      Promise.resolve(asked.map((id) => account(id)))
    )
    const all = ids(250)

    const found = await readTenantAccounts({ findManyByIds } as never, 't1', [...all, ...all])

    expect(findManyByIds).toHaveBeenCalledTimes(3)
    expect(findManyByIds.mock.calls.map(([call]) => call.ids.length)).toEqual([
      MAX_IDS_PER_BATCH,
      MAX_IDS_PER_BATCH,
      50
    ])
    expect(findManyByIds.mock.calls.every(([call]) => call.tenantId === 't1')).toBe(true)
    expect(found.size).toBe(250)
  })

  // Scenario: exactly two full batches of ids. Expected: two calls and no empty third. Why: a batch read
  // asked for no ids is the `IN ()` query the port forbids.
  it('asks no empty batch when the ids fill whole batches', async () => {
    const findManyByIds = jest.fn(({ ids: asked }: { ids: string[]; tenantId: string }) =>
      Promise.resolve(asked.map((id) => account(id)))
    )

    await readTenantAccounts({ findManyByIds } as never, 't1', ids(MAX_IDS_PER_BATCH * 2))

    expect(findManyByIds.mock.calls.map(([call]) => call.ids.length)).toEqual([
      MAX_IDS_PER_BATCH,
      MAX_IDS_PER_BATCH
    ])
  })

  // Scenario: a host that ignores the tenant, or answers an id nobody asked for.
  it('keeps only accounts of this tenant that were asked for', async () => {
    const findManyByIds = jest
      .fn()
      .mockResolvedValue([account('a'), account('b', 'other'), account('stranger')])

    const found = await readTenantAccounts({ findManyByIds } as never, 't1', ['a', 'b'])

    expect([...found.keys()]).toEqual(['a'])
  })

  // Scenario: no batch read. Expected: one read per id, at most MAX_IN_FLIGHT at once, a missing
  // account absent.
  it('falls back to one read per id with a bounded number in flight', async () => {
    let active = 0
    let peak = 0
    const findById = jest.fn(async ({ id }: { id: string }) => {
      active += 1
      peak = Math.max(peak, active)
      await new Promise((resolve) => setImmediate(resolve))
      active -= 1
      return id === 'u3' ? null : account(id)
    })
    const users = { findById } as never

    const found = await readTenantAccounts(users, 't1', ids(30))

    expect(findById).toHaveBeenCalledTimes(30)
    expect(peak).toBeLessThanOrEqual(MAX_IN_FLIGHT)
    expect(found.size).toBe(29)
    expect(found.has('u3')).toBe(false)
    expect(findById).toHaveBeenCalledWith({ id: 'u0', tenantId: 't1' })
  })
})
