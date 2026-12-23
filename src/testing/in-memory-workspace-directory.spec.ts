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
})
