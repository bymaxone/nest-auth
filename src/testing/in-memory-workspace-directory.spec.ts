/**
 * @fileoverview Tests for the in-memory directory port: owner order and its tie-break.
 *
 * @layer Test
 */

import { directoryPort } from './in-memory-workspace-directory'
import type { AuthMembership } from '../server/interfaces/membership-repository.interface'
import type { AuthWorkspace } from '../server/interfaces/workspace-repository.interface'

const AT = new Date('2026-01-01T00:00:00.000Z')

function member(userId: string, createdAt: Date): AuthMembership {
  return {
    tenantId: 't1',
    workspaceId: 'w1',
    userId,
    role: 'OWNER',
    status: 'active',
    invitedByUserId: null,
    updatedAt: createdAt,
    createdAt
  }
}

describe('directoryPort', () => {
  // Scenario: owners joined at the same instant, in the reverse of id order.
  // Expected: oldest first, and ties broken by user id so the order is stable.
  it('orders owners oldest first and breaks a tie by user id', async () => {
    const workspace = {
      id: 'w1',
      tenantId: 't1',
      name: 'Acme',
      status: 'active',
      createdAt: AT,
      deletionScheduledAt: new Date(AT)
    } as AuthWorkspace
    const members = new Map(
      [member('u-b', AT), member('u-a', AT), member('u-c', new Date(AT.getTime() - 1))].map((m) => [
        m.userId,
        m
      ])
    )
    const port = directoryPort(new Map([[workspace.id, workspace]]), members)

    const page = await port.list!({ tenantId: 't1', ownerRole: 'OWNER', limit: 5 })

    expect(page.items[0]?.ownerUserIds).toEqual(['u-c', 'u-a', 'u-b'])
    expect(page.items[0]?.workspace.deletionScheduledAt).toEqual(AT)
  })

  // Scenario: two tenants hold a workspace with the same id and the same creation instant, and the page size
  // splits them. Expected: both come back across the pages, so the order is total with the tenant in it.
  it('keeps two tenants workspaces of the same id and instant apart across a page boundary', async () => {
    const make = (tenantId: string): AuthWorkspace =>
      ({
        id: 'w1',
        tenantId,
        name: 'Acme',
        status: 'active',
        createdAt: AT,
        deletionScheduledAt: null
      }) as AuthWorkspace
    const port = directoryPort(
      new Map([
        ['t1/w1', make('t1')],
        ['t2/w1', make('t2')]
      ]),
      new Map()
    )

    const first = await port.listAcrossTenants!({ ownerRole: 'OWNER', limit: 1 })
    const second = await port.listAcrossTenants!({
      ownerRole: 'OWNER',
      limit: 1,
      cursor: first.nextCursor ?? ''
    })

    expect([...first.items, ...second.items].map((r) => r.workspace.tenantId)).toEqual(['t1', 't2'])
    expect(second.nextCursor).toBeNull()
  })

  // Scenario: an id and a tenant id carry the separator a joined key would use, so two different pairs join to
  // the same text at the same instant. Expected: both rows still come back across a page boundary.
  it('keeps pairs whose joined ids read the same apart across a page boundary', async () => {
    const make = (tenantId: string, id: string): AuthWorkspace =>
      ({
        id,
        tenantId,
        name: 'Acme',
        status: 'active',
        createdAt: AT,
        deletionScheduledAt: null
      }) as AuthWorkspace
    const port = directoryPort(
      new Map([
        ['x', make('c', 'a\u0000b')],
        ['y', make('b\u0000c', 'a')]
      ]),
      new Map()
    )

    const first = await port.listAcrossTenants!({ ownerRole: 'OWNER', limit: 1 })
    const second = await port.listAcrossTenants!({
      ownerRole: 'OWNER',
      limit: 1,
      cursor: first.nextCursor ?? ''
    })

    expect([...first.items, ...second.items].map((r) => r.workspace.tenantId).sort()).toEqual([
      'b\u0000c',
      'c'
    ])
    expect(second.nextCursor).toBeNull()
  })

  const workspaceOf = (
    tenantId: string,
    id: string,
    name = 'Acme',
    createdAt = AT
  ): AuthWorkspace =>
    ({
      id,
      tenantId,
      name,
      status: 'active',
      createdAt,
      deletionScheduledAt: null
    }) as AuthWorkspace
  const memberOf = (tenantId: string, workspaceId: string, userId: string): AuthMembership => ({
    ...member(userId, AT),
    tenantId,
    workspaceId
  })

  // Scenario: four owners at one instant, inserted in every possible order. Expected: the first three by user id each time.
  it('breaks an owner tie by user id whatever the insertion order', async () => {
    const ids = ['u-a', 'u-b', 'u-c', 'u-d']
    const orders = (xs: string[]): string[][] =>
      xs.length <= 1
        ? [xs]
        : xs.flatMap((x, i) =>
            orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((o) => [x, ...o])
          )

    for (const order of orders(ids)) {
      const port = directoryPort(
        new Map([['w1', workspaceOf('t1', 'w1')]]),
        new Map(order.map((u) => [u, member(u, AT)]))
      )

      const page = await port.list!({ tenantId: 't1', ownerRole: 'OWNER', limit: 5 })

      expect(page.items[0]?.ownerUserIds).toEqual(ids.slice(0, 3))
      expect(page.items[0]?.ownerCount).toBe(4)
    }
  })

  // Scenario: memberships of another workspace of the tenant, and of the same workspace id in another tenant.
  // Expected: neither is counted in the row.
  it('counts only the members of that tenant and workspace', async () => {
    const port = directoryPort(
      new Map([['w1', workspaceOf('t1', 'w1')]]),
      new Map([
        ['a', memberOf('t1', 'w1', 'u-1')],
        ['b', memberOf('t1', 'w2', 'u-2')],
        ['c', memberOf('t2', 'w1', 'u-3')]
      ])
    )

    const page = await port.list!({ tenantId: 't1', ownerRole: 'OWNER', limit: 5 })

    expect(page.items[0]).toMatchObject({ memberCount: 1, ownerUserIds: ['u-1'], ownerCount: 1 })
  })

  // Scenario: a suspended membership of the workspace. Expected: neither a member nor an owner is counted for it.
  it('counts only the active memberships', async () => {
    const port = directoryPort(
      new Map([['w1', workspaceOf('t1', 'w1')]]),
      new Map([
        ['a', memberOf('t1', 'w1', 'u-1')],
        ['b', { ...memberOf('t1', 'w1', 'u-2'), status: 'suspended' } as AuthMembership]
      ])
    )

    const page = await port.list!({ tenantId: 't1', ownerRole: 'OWNER', limit: 5 })

    expect(page.items[0]).toMatchObject({ memberCount: 1, ownerUserIds: ['u-1'], ownerCount: 1 })
  })

  // Scenario: a count for one tenant while another holds workspaces. Expected: only that tenant's.
  it('counts one tenant only', async () => {
    const port = directoryPort(
      new Map([
        ['1', workspaceOf('t1', 'w1')],
        ['2', workspaceOf('t2', 'w2')],
        ['3', workspaceOf('t2', 'w3')]
      ]),
      new Map()
    )

    expect((await port.count!({ tenantId: 't1' })).total).toBe(1)
    expect(await port.countAcrossTenants!()).toMatchObject({ total: 3, tenants: 2 })
  })

  // Scenario: a cursor of one list used on another list. Expected: it restarts that list, never continues it.
  describe('a cursor pages the list it was issued for', () => {
    const rows = [1, 2, 3].map((n) =>
      workspaceOf('t1', `w${n}`, `Alpha ${n}`, new Date(AT.getTime() - n))
    )
    const other = workspaceOf('t2', 'w9', 'Alpha 9', new Date(AT.getTime() - 9))
    const port = directoryPort(
      new Map([...rows, other].map((w) => [`${w.tenantId}/${w.id}`, w])),
      new Map()
    )
    const base = { ownerRole: 'OWNER', limit: 1 }
    const firstId = (page: { items: { workspace: { id: string } }[] }): string | undefined =>
      page.items[0]?.workspace.id

    it.each<[string, Record<string, unknown>]>([
      ['another query', { query: 'alpha' }],
      ['other statuses', { statuses: ['active', 'suspended'] }],
      ['another workspace id', { workspaceId: 'w1' }]
    ])('restarts a tenant list asked with %s', async (_name, change) => {
      const first = await port.list!({ ...base, tenantId: 't1', query: 'Alpha' })

      const again = await port.list!({
        ...base,
        tenantId: 't1',
        query: 'Alpha',
        ...change,
        cursor: first.nextCursor ?? ''
      } as never)

      expect(firstId(again)).toBe(firstId(first))
    })

    it('restarts a tenant list asked for another tenant', async () => {
      const first = await port.list!({ ...base, tenantId: 't1' })

      const again = await port.list!({ ...base, tenantId: 't2', cursor: first.nextCursor ?? '' })

      expect(firstId(again)).toBe('w9')
    })

    it.each<[string, Record<string, unknown>]>([
      ['another query', { query: 'alpha' }],
      ['other statuses', { statuses: ['active', 'suspended'] }],
      ['other tenant ids', { tenantIds: ['t1', 't2', 't3'] }]
    ])('restarts an across-tenants list asked with %s', async (_name, change) => {
      const ask = { ...base, query: 'Alpha', statuses: ['active'], tenantIds: ['t1', 't2'] }
      const first = await port.listAcrossTenants!(ask as never)

      const again = await port.listAcrossTenants!({
        ...ask,
        ...change,
        cursor: first.nextCursor ?? ''
      } as never)

      expect(firstId(again)).toBe(firstId(first))
    })

    it('restarts an across-tenants list handed the cursor of a tenant list', async () => {
      const first = await port.list!({ ...base, tenantId: 't1' })

      const again = await port.listAcrossTenants!({ ...base, cursor: first.nextCursor ?? '' })

      expect(firstId(again)).toBe(firstId(await port.listAcrossTenants!(base)))
    })

    it('continues the same list from its cursor', async () => {
      const first = await port.list!({ ...base, tenantId: 't1' })

      const second = await port.list!({ ...base, tenantId: 't1', cursor: first.nextCursor ?? '' })

      expect([firstId(first), firstId(second)]).toEqual(['w1', 'w2'])
    })
  })
})
