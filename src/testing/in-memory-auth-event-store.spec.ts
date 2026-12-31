/**
 * @fileoverview The in-memory authentication event store: the five port methods, the copies it keeps,
 * its keyset paging and the reset and size it adds.
 *
 * Layer: unit. Goal: the store a host tests against honours each rule the port states.
 * Mocks: none.
 *
 * @layer Test
 */

import { randomUUID } from 'node:crypto'

import type { AuthEventRecord } from '../server/interfaces/auth-event-repository.interface'
import { createInMemoryAuthEventStore } from './in-memory-auth-event-store'

const FROM = '2010-01-01T00:00:00.000Z'
const TO = '2010-01-02T00:00:00.000Z'

function event(over: Partial<AuthEventRecord> = {}): AuthEventRecord {
  return {
    id: randomUUID(),
    at: '2010-01-01T10:00:00.000Z',
    type: 'login',
    plane: 'dashboard',
    tenantId: 't1',
    userId: randomUUID(),
    email: null,
    reason: null,
    ip: '203.0.113.7',
    userAgent: 'agent',
    sessionFamily: null,
    via: 'password',
    ...over
  }
}

describe('createInMemoryAuthEventStore', () => {
  it('copies a record in and out', async () => {
    const { repository } = createInMemoryAuthEventStore()
    const sent = event()
    await repository.append(sent)
    sent.type = 'logout'

    const first = await repository.list({ from: FROM, to: TO, limit: 10 })
    first.items[0]!.type = 'register'
    const second = await repository.list({ from: FROM, to: TO, limit: 10 })

    expect(second.items[0]!.type).toBe('login')
  })

  it('lists newest first, by instant and then by id, and pages without a gap or a repeat', async () => {
    const { repository } = createInMemoryAuthEventStore()
    const rows = [
      event({ id: 'b', at: '2010-01-01T10:00:00.000Z' }),
      event({ id: 'a', at: '2010-01-01T10:00:00.000Z' }),
      event({ id: 'c', at: '2010-01-01T09:00:00.000Z' })
    ]
    for (const row of rows) await repository.append(row)

    const one = await repository.list({ from: FROM, to: TO, limit: 1 })
    const two = await repository.list({ from: FROM, to: TO, limit: 1, cursor: one.nextCursor! })
    const three = await repository.list({ from: FROM, to: TO, limit: 5, cursor: two.nextCursor! })

    expect([one, two, three].flatMap((page) => page.items.map((row) => row.id))).toEqual([
      'b',
      'a',
      'c'
    ])
    expect(three.nextCursor).toBeNull()
  })

  it("keeps a page's place when a row is purged between pages", async () => {
    const { repository } = createInMemoryAuthEventStore()
    for (const at of ['10', '09', '08'])
      await repository.append(event({ at: `2010-01-01T${at}:00:00.000Z` }))
    const one = await repository.list({ from: FROM, to: TO, limit: 1 })
    await repository.purge({ before: new Date('2010-01-01T08:30:00.000Z'), limit: 10 })

    const two = await repository.list({ from: FROM, to: TO, limit: 5, cursor: one.nextCursor! })

    expect(two.items.map((row) => row.at)).toEqual(['2010-01-01T09:00:00.000Z'])
  })

  it.each([
    '',
    'not a cursor',
    Buffer.from('{}').toString('base64url'),
    Buffer.from('[1]').toString('base64url'),
    Buffer.from('[1,2]').toString('base64url'),
    Buffer.from('[0,"z",3]').toString('base64url'),
    Buffer.from('7').toString('base64url'),
    Buffer.from('null').toString('base64url')
  ])('restarts the list on the malformed cursor %p', async (cursor) => {
    const { repository } = createInMemoryAuthEventStore()
    await repository.append(event())

    const page = await repository.list({ from: FROM, to: TO, limit: 5, cursor })

    expect(page.items).toHaveLength(1)
  })

  it('returns an empty page for a limit of zero', async () => {
    const { repository } = createInMemoryAuthEventStore()
    await repository.append(event())

    expect(await repository.list({ from: FROM, to: TO, limit: 0 })).toEqual({
      items: [],
      nextCursor: null
    })
  })

  it('takes the window as from inclusive and to exclusive', async () => {
    const { repository } = createInMemoryAuthEventStore()
    await repository.append(event({ at: FROM }))
    await repository.append(event({ at: TO }))

    const page = await repository.list({ from: FROM, to: TO, limit: 5 })

    expect(page.items.map((row) => row.at)).toEqual([FROM])
  })

  it('filters by type, reason, user, email, address, family and plane, each exactly', async () => {
    const { repository } = createInMemoryAuthEventStore()
    const user = randomUUID()
    const family = randomUUID()
    const target = event({
      type: 'login_failed',
      reason: 'invalid_credentials',
      userId: user,
      email: 'A@x.io',
      ip: 'AB::1',
      sessionFamily: family
    })
    await repository.append(target)
    await repository.append(event({ reason: null, email: 'a@x.io', ip: 'ab::1' }))
    const base = { from: FROM, to: TO, limit: 10 }
    const ids = async (over: object): Promise<string[]> =>
      (await repository.list({ ...base, ...over })).items.map((row) => row.id)

    expect(await ids({ types: ['login_failed'] })).toEqual([target.id])
    expect(await ids({ reasons: ['invalid_credentials'] })).toEqual([target.id])
    expect(await ids({ userId: user })).toEqual([target.id])
    expect(await ids({ email: 'A@x.io' })).toEqual([target.id])
    expect(await ids({ ip: 'AB::1' })).toEqual([target.id])
    expect(await ids({ sessionFamily: family })).toEqual([target.id])
    expect(await ids({ plane: 'platform' })).toEqual([])
  })

  it('applies tenantId and tenantIds together, and treats the empty string as a tenant', async () => {
    const { repository } = createInMemoryAuthEventStore()
    const platform = event({ tenantId: '', plane: 'platform' })
    const one = event({ tenantId: 't1' })
    await repository.append(platform)
    await repository.append(one)
    await repository.append(event({ tenantId: 't2' }))
    const base = { from: FROM, to: TO, limit: 10 }

    const empty = await repository.list({ ...base, tenantId: '' })
    const both = await repository.list({ ...base, tenantIds: ['t1', ''] })
    const narrowed = await repository.list({ ...base, tenantId: 't1', tenantIds: ['t1', 't2'] })

    expect(empty.items.map((row) => row.id)).toEqual([platform.id])
    expect(both.items).toHaveLength(2)
    expect(narrowed.items.map((row) => row.id)).toEqual([one.id])
  })

  it('counts by type and reason, ignoring other types when types are given', async () => {
    const { repository } = createInMemoryAuthEventStore()
    await repository.append(event({ type: 'login_failed', reason: 'invalid_credentials' }))
    await repository.append(event({ type: 'login_failed', reason: 'invalid_credentials' }))
    await repository.append(event({ type: 'login_failed', reason: 'locked_out' }))
    await repository.append(event({ type: 'login' }))

    const all = await repository.countByReason({ from: FROM, to: TO })
    const failed = await repository.countByReason({ from: FROM, to: TO, types: ['login_failed'] })

    expect(all).toHaveLength(3)
    expect(failed).toEqual(
      expect.arrayContaining([
        { type: 'login_failed', reason: 'invalid_credentials', count: 2 },
        { type: 'login_failed', reason: 'locked_out', count: 1 }
      ])
    )
    expect(failed).toHaveLength(2)
  })

  it('counts by address, busiest first, ties by address, with distinct users, cut at topN', async () => {
    const { repository } = createInMemoryAuthEventStore()
    const user = randomUUID()
    await repository.append(event({ ip: 'b', userId: user }))
    await repository.append(event({ ip: 'b', userId: user }))
    await repository.append(event({ ip: 'a', userId: null }))
    await repository.append(event({ ip: 'z', userId: null }))
    await repository.append(event({ ip: 'y', userId: null }))
    await repository.append(event({ ip: 'c', userId: user }))
    await repository.append(event({ ip: 'c', userId: randomUUID() }))
    await repository.append(event({ ip: 'c', userId: null }))

    const all = await repository.countByIp({ from: FROM, to: TO })
    const top = await repository.countByIp({ from: FROM, to: TO, topN: 2 })

    expect(all).toEqual([
      { ip: 'c', count: 3, distinctUsers: 2 },
      { ip: 'b', count: 2, distinctUsers: 1 },
      { ip: 'a', count: 1, distinctUsers: 0 },
      { ip: 'y', count: 1, distinctUsers: 0 },
      { ip: 'z', count: 1, distinctUsers: 0 }
    ])
    expect(top.map((row) => row.ip)).toEqual(['c', 'b'])
  })

  it('purges the oldest rows first, up to the limit, inside the tenant when one is named', async () => {
    const { repository, size } = createInMemoryAuthEventStore()
    await repository.append(event({ at: '2010-01-01T01:00:00.000Z', tenantId: 't1' }))
    await repository.append(event({ at: '2010-01-01T02:00:00.000Z', tenantId: 't1' }))
    await repository.append(
      event({ at: '2010-01-01T03:00:00.000Z', tenantId: '', plane: 'platform' })
    )
    await repository.append(event({ at: '2010-01-01T04:00:00.000Z', tenantId: 't1' }))
    const before = new Date('2010-01-01T04:00:00.000Z')

    expect(await repository.purge({ tenantId: 't1', before, limit: 1 })).toBe(1)
    const rest = await repository.list({ from: FROM, to: TO, limit: 10 })
    expect(rest.items.map((row) => row.at)).not.toContain('2010-01-01T01:00:00.000Z')
    expect(await repository.purge({ tenantId: '', before, limit: 10 })).toBe(1)
    expect(await repository.purge({ before, limit: 10 })).toBe(1)
    expect(size()).toBe(1)
  })

  it('empties itself on reset, through the adapter too', async () => {
    const { repository, adapter, reset, size } = createInMemoryAuthEventStore()
    await repository.append(event())
    await reset()
    await repository.append(event())
    await adapter.reset?.()

    expect(size()).toBe(0)
    expect(adapter.repository).toBe(repository)
  })
})
