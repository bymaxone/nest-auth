/**
 * @fileoverview The in-memory directory's cursors through `WorkspaceAdminService`: a list that the service
 * accepts for every filter it accepts, paged to its end.
 *
 * @layer Test
 */

import { createInMemoryWorkspaceStore } from '@bymax-one/nest-auth/testing'

import { PLATFORM, setup } from './__tests__/workspace-admin.fixtures'

/** The longest accepted id, tenant or query, in the characters that take the most bytes. */
const LONGEST = (head: number): string => `${String(head).padStart(4, '0')}${'😀'.repeat(124)}`

const AUDIT = { type: 'workspace.created' } as never

/** A store holding `perTenant` workspaces in each of `tenants` tenants, every id and tenant of the longest size. */
async function arranged(tenants: number, perTenant: number, name: string) {
  const store = createInMemoryWorkspaceStore()
  const tenantIds = Array.from({ length: tenants }, (_, i) => LONGEST(i))
  for (const [t, tenantId] of tenantIds.entries()) {
    for (let w = 0; w < perTenant; w++) {
      await store.workspaces.createWithOwner({
        tenantId,
        workspaceId: LONGEST(t * perTenant + w),
        name,
        ownerUserId: 'u1',
        ownerRole: 'OWNER',
        maxWorkspacesPerUser: 0,
        audit: AUDIT
      })
    }
  }
  const { service } = setup({ repo: { listAcrossTenants: store.workspaces.listAcrossTenants } })
  return { service, tenantIds }
}

type Service = Awaited<ReturnType<typeof arranged>>['service']

/** Every row of a list, one at a time, each cursor handed back to the service as the next call's input. */
async function pagedOne(service: Service, filters: Record<string, unknown>) {
  const rows: string[][] = []
  const lengths: number[] = []
  let cursor: string | undefined
  do {
    const page = await service.listWorkspacesAcrossTenants(
      { ...filters, limit: 1, ...(cursor === undefined ? {} : { cursor }) },
      PLATFORM
    )
    rows.push(...page.items.map((row) => [row.tenantId, row.id]))
    cursor = page.nextCursor ?? undefined
    lengths.push(cursor?.length ?? 0)
    // A cursor that is not handed back restarts the list, so the walk fails instead of never ending.
    if (lengths.length > 500) throw new Error('the cursor did not advance the list')
  } while (cursor !== undefined)
  return { rows, longest: Math.max(...lengths) }
}

async function wholeList(service: Service, filters: Record<string, unknown>) {
  const page = await service.listWorkspacesAcrossTenants({ ...filters, limit: 100 }, PLATFORM)
  return page.items.map((row) => [row.tenantId, row.id])
}

describe('the in-memory directory cursor through WorkspaceAdminService', () => {
  // Scenario: 50 tenants of the longest accepted id, two workspaces each, named by the longest accepted query,
  // paged one row at a time. Expected: every cursor is accepted back, and the rows come once, in the order of
  // the unpaged list.
  it.each([
    ['the 50 longest tenants', true, false],
    ['the longest query', false, true],
    ['the 50 longest tenants and the longest query', true, true]
  ])('pages every row once for %s', async (_what, narrow, search) => {
    // Arrange
    const query = LONGEST(9999)
    const { service, tenantIds } = await arranged(50, 2, search ? query : 'Acme')
    const filters = {
      ...(narrow ? { tenantIds } : {}),
      ...(search ? { query } : {})
    }
    const expected = await wholeList(service, filters)

    // Act
    const paged = await pagedOne(service, filters)

    // Assert
    expect([paged.rows, paged.longest <= 4096, expected.length]).toEqual([expected, true, 100])
    expect(new Set(paged.rows.map((row) => row.join('|'))).size).toBe(100)
  })
})
