/**
 * @fileoverview The directory kit passes on the in-memory store, fails on stores that break each rule, and
 * skips by name when the repository has no directory methods.
 *
 * @layer Test
 */

import { MEMBER, OWNER } from './__tests__/workspace-conformance.mutants'
import { createInMemoryWorkspaceStore } from './in-memory-workspace-store'
import type { WorkspacePortAdapter } from './workspace-conformance.types'
import {
  runWorkspaceDirectoryConformance,
  workspaceDirectoryCaseNames,
  workspaceDirectoryConformanceCases
} from './workspace-directory-conformance'
import { WorkspaceCaseSkipped } from './case-kit'
import type { WorkspaceDirectoryRow } from '../server/interfaces/workspace-directory.interface'
import type { IWorkspaceRepository } from '../server/interfaces/workspace-repository.interface'
import type { WorkspaceCounts } from '../server/interfaces/workspace-directory.interface'

function adapterOver(
  wrap: (ws: IWorkspaceRepository) => IWorkspaceRepository
): WorkspacePortAdapter {
  const store = createInMemoryWorkspaceStore()
  return {
    workspaces: wrap(store.workspaces),
    memberships: store.memberships,
    ownerRole: OWNER,
    memberRole: MEMBER,
    reset: store.reset,
    hooks: { suspendMembership: store.suspendMembership, enforcesOwnerCap: true }
  }
}

/** The names of the cases that fail on a store whose repository is altered. */
async function failing(
  wrap: (ws: IWorkspaceRepository) => IWorkspaceRepository
): Promise<string[]> {
  const report = await runWorkspaceDirectoryConformance(adapterOver(wrap), { requireAll: true })
  return report.results.filter((r) => r.status === 'failed').map((r) => r.name)
}

describe('the directory conformance kit', () => {
  // Scenario: the in-memory store. Expected: every case passes, none skipped.
  it('passes every case on the in-memory store', async () => {
    const report = await runWorkspaceDirectoryConformance(
      adapterOver((ws) => ws),
      { requireAll: true }
    )

    expect(report.results.filter((r) => r.status !== 'passed')).toEqual([])
    expect(report.results.map((r) => r.name)).toEqual([...workspaceDirectoryCaseNames])
  })

  // Scenario: a store whose pages hold at most two rows, which the port allows: it promises a cursor, not a full
  // page. Expected: every case passes, because each read follows the cursor.
  it('passes every case on a store that caps its pages at two rows', async () => {
    const cap =
      <P extends { limit: number }, R>(read: (p: P) => Promise<R>) =>
      (p: P): Promise<R> =>
        read({ ...p, limit: Math.min(p.limit, 2) })
    const report = await runWorkspaceDirectoryConformance(
      adapterOver((ws) => ({
        ...ws,
        list: cap(ws.list!.bind(ws)),
        listAcrossTenants: cap(ws.listAcrossTenants!.bind(ws))
      })),
      { requireAll: true }
    )

    expect(report.results.filter((r) => r.status !== 'passed')).toEqual([])
  })

  // Scenario: a repository without the four methods. Expected: each case is skipped, by name, and a
  // `requireAll` run fails each instead.
  it('skips every case by name without the methods, and fails them under requireAll', async () => {
    const bare = (ws: IWorkspaceRepository): IWorkspaceRepository => {
      const { list, count, listAcrossTenants, countAcrossTenants, ...rest } = ws
      void [list, count, listAcrossTenants, countAcrossTenants]
      return rest
    }

    const lenient = await runWorkspaceDirectoryConformance(adapterOver(bare))
    const strict = await runWorkspaceDirectoryConformance(adapterOver(bare), { requireAll: true })

    expect(lenient.skipped).toBe(workspaceDirectoryCaseNames.length)
    expect(lenient.results.every((r) => r.status === 'skipped' && r.error !== undefined)).toBe(true)
    expect(strict.failed).toBe(workspaceDirectoryCaseNames.length)
  })

  // Scenario: each rule broken once. Expected: the case that guards it fails.
  it.each([
    [
      'a list that ignores the tenant',
      (ws: IWorkspaceRepository) => ({
        ...ws,
        list: async (p: Parameters<NonNullable<IWorkspaceRepository['list']>>[0]) =>
          ws.listAcrossTenants!({
            ownerRole: p.ownerRole,
            limit: p.limit,
            ...(p.cursor ? { cursor: p.cursor } : {})
          })
      }),
      'w.list.tenant-scope'
    ],
    [
      'a list that ignores the statuses',
      (ws: IWorkspaceRepository) => ({
        ...ws,
        list: async (p: Parameters<NonNullable<IWorkspaceRepository['list']>>[0]) =>
          ws.list!({ ...p, statuses: undefined as never })
      }),
      'w.list.statuses-filter'
    ],
    [
      'a list that ignores the query',
      (ws: IWorkspaceRepository) => ({
        ...ws,
        list: async (p: Parameters<NonNullable<IWorkspaceRepository['list']>>[0]) =>
          ws.list!({ ...p, query: undefined as never })
      }),
      'w.list.query'
    ],
    [
      'a list that ignores the workspace id',
      (ws: IWorkspaceRepository) => ({
        ...ws,
        list: async (p: Parameters<NonNullable<IWorkspaceRepository['list']>>[0]) =>
          ws.list!({ ...p, workspaceId: undefined as never })
      }),
      'w.list.workspace-id'
    ],
    [
      'a list that lists owners newest first',
      (ws: IWorkspaceRepository) => ({
        ...ws,
        list: async (p: Parameters<NonNullable<IWorkspaceRepository['list']>>[0]) => {
          const page = await ws.list!(p)
          return {
            ...page,
            items: page.items.map((r) => ({ ...r, ownerUserIds: [...r.ownerUserIds].reverse() }))
          }
        }
      }),
      'w.list.owners-and-members'
    ],
    [
      'a list that reports one page only',
      (ws: IWorkspaceRepository) => ({
        ...ws,
        list: async (p: Parameters<NonNullable<IWorkspaceRepository['list']>>[0]) => ({
          ...(await ws.list!(p)),
          nextCursor: null
        })
      }),
      'w.list.pages-cover-all'
    ],
    [
      'a list that never ends',
      (ws: IWorkspaceRepository) => ({
        ...ws,
        list: async (p: Parameters<NonNullable<IWorkspaceRepository['list']>>[0]) => ({
          ...(await ws.list!(p)),
          nextCursor: 'again'
        })
      }),
      'w.list.pages-cover-all'
    ],
    [
      'a list that finds nothing',
      (ws: IWorkspaceRepository) => ({
        ...ws,
        list: async () => ({ items: [], nextCursor: null })
      }),
      'w.list.owners-and-members'
    ],
    [
      'a list that finds nothing for one workspace',
      (ws: IWorkspaceRepository) => ({
        ...ws,
        list: async () => ({ items: [], nextCursor: null })
      }),
      'w.list.workspace-id'
    ],
    [
      'a count that drops a state',
      (ws: IWorkspaceRepository) => ({
        ...ws,
        count: async (p: { tenantId: string }) => {
          const counts = await ws.count!(p)
          const { suspended, ...byStatus } = counts.byStatus
          void suspended
          return { ...counts, byStatus } as never
        }
      }),
      'w.count.by-status'
    ],
    [
      'an across-tenants list that ignores tenantIds',
      (ws: IWorkspaceRepository) => ({
        ...ws,
        listAcrossTenants: async (
          p: Parameters<NonNullable<IWorkspaceRepository['listAcrossTenants']>>[0]
        ) => ws.listAcrossTenants!({ ...p, tenantIds: undefined as never })
      }),
      'w.across.tenants'
    ]
  ])('fails on %s', async (_name, wrap, expected) => {
    await expect(failing(wrap)).resolves.toContain(expected)
  })

  // Scenario: each rule broken once more, in the way that reaches one specific check. Expected: the case
  // fails with the sentence that names that check, so no check is left unnamed or unread.
  type ListParams = Parameters<NonNullable<IWorkspaceRepository['list']>>[0]
  const withList =
    (
      change: (
        ws: IWorkspaceRepository,
        p: ListParams
      ) => ReturnType<NonNullable<IWorkspaceRepository['list']>>
    ) =>
    (ws: IWorkspaceRepository): IWorkspaceRepository => ({ ...ws, list: (p) => change(ws, p) })
  const mapItems = (
    change: (row: WorkspaceDirectoryRow) => WorkspaceDirectoryRow
  ): ((ws: IWorkspaceRepository) => IWorkspaceRepository) =>
    withList(async (ws, p) => {
      const page = await ws.list!(p)
      return { ...page, items: page.items.map(change) }
    })
  const withCountAcross =
    (
      change: (real: WorkspaceCounts & { tenants: number }) => WorkspaceCounts & { tenants: number }
    ) =>
    (ws: IWorkspaceRepository): IWorkspaceRepository => ({
      ...ws,
      countAcrossTenants: async () => change(await ws.countAcrossTenants!())
    })

  it.each<[string, (ws: IWorkspaceRepository) => IWorkspaceRepository, string, string]>([
    [
      'a list that stops after one page',
      withList(async (ws, p) => ({ ...(await ws.list!(p)), nextCursor: null })),
      'w.list.pages-cover-all',
      'every workspace once'
    ],
    [
      'a list that answers each page oldest first',
      withList(async (ws, p) => {
        const page = await ws.list!(p)
        return { ...page, items: [...page.items].reverse() }
      }),
      'w.list.pages-cover-all',
      'newest first, ties by id'
    ],
    [
      'a list that finds nothing for the tenant',
      withList(async () => ({ items: [], nextCursor: null })),
      'w.list.tenant-scope',
      'the tenant lists its own workspace'
    ],
    [
      'a list that ignores the tenant',
      withList(async (ws, p) =>
        ws.listAcrossTenants!({
          ownerRole: p.ownerRole,
          limit: p.limit,
          ...(p.cursor ? { cursor: p.cursor } : {})
        })
      ),
      'w.list.tenant-scope',
      'the tenant never lists another tenant'
    ],
    [
      'a list that ignores the statuses',
      withList((ws, p) => ws.list!({ ...p, statuses: undefined as never })),
      'w.list.statuses-filter',
      'suspended only'
    ],
    [
      'a list that ignores the active filter only',
      withList((ws, p) =>
        ws.list!(p.statuses?.[0] === 'active' ? { ...p, statuses: undefined as never } : p)
      ),
      'w.list.statuses-filter',
      'active only'
    ],
    [
      'a list that ignores the query',
      withList((ws, p) => ws.list!({ ...p, query: undefined as never })),
      'w.list.query',
      'a substring in another case matches'
    ],
    [
      'a list that ignores a query nothing matches',
      withList((ws, p) =>
        ws.list!(p.query?.startsWith('none-') ? { ...p, query: undefined as never } : p)
      ),
      'w.list.query',
      'a string no name holds matches nothing'
    ],
    [
      'a list that ignores the workspace id',
      withList((ws, p) => ws.list!({ ...p, workspaceId: undefined as never })),
      'w.list.workspace-id',
      'only the workspace asked for'
    ],
    [
      'a list that reports no member',
      mapItems((r) => ({ ...r, memberCount: 0 })),
      'w.list.workspace-id',
      'its size and owner'
    ],
    [
      'a list that lists owners newest first',
      mapItems((r) => ({ ...r, ownerUserIds: [...r.ownerUserIds].reverse() })),
      'w.list.owners-and-members',
      'three owners, oldest membership first'
    ],
    [
      'a list that counts one owner too many',
      mapItems((r) => ({ ...r, ownerCount: r.ownerCount + 1 })),
      'w.list.owners-and-members',
      'the full owner and member counts'
    ],
    [
      'a count that drops a state',
      (ws) => ({
        ...ws,
        count: async (p: { tenantId: string }) => {
          const { suspended, ...byStatus } = (await ws.count!(p)).byStatus
          void suspended
          return { ...(await ws.count!(p)), byStatus } as never
        }
      }),
      'w.count.by-status',
      'every state is present'
    ],
    [
      'a count that never moves',
      (ws) => {
        let first: Awaited<ReturnType<NonNullable<IWorkspaceRepository['count']>>> | undefined
        return {
          ...ws,
          count: async (p: { tenantId: string }) => (first ??= await ws.count!(p))
        }
      },
      'w.count.by-status',
      'the counts moved by what was made'
    ],
    [
      'a count whose total is one too high',
      (ws) => ({
        ...ws,
        count: async (p: { tenantId: string }) => {
          const counts = await ws.count!(p)
          return { ...counts, total: counts.total + 1 }
        }
      }),
      'w.count.by-status',
      'the total is the sum of the states'
    ],
    [
      'an across-tenants list that finds nothing',
      (ws) => ({ ...ws, listAcrossTenants: async () => ({ items: [], nextCursor: null }) }),
      'w.across.tenants',
      'both tenants listed, newest first'
    ],
    [
      'an across-tenants list that ignores tenantIds',
      (ws) => ({
        ...ws,
        listAcrossTenants: (p) => ws.listAcrossTenants!({ ...p, tenantIds: undefined as never })
      }),
      'w.across.tenants',
      '`tenantIds` narrows the list'
    ],
    [
      'a count that reads every tenant',
      (ws) => ({
        ...ws,
        count: async () => {
          const { total, byStatus } = await ws.countAcrossTenants!()
          return { total, byStatus }
        }
      }),
      'w.count.by-status',
      'in this tenant only'
    ],
    [
      'an across-tenants list that ignores the cursor',
      (ws) => ({
        ...ws,
        listAcrossTenants: (p) => ws.listAcrossTenants!({ ...p, cursor: undefined as never })
      }),
      'w.across.tenants',
      'one row at a time reaches every row once'
    ],
    [
      'an across-tenants list that ends after one page',
      (ws) => ({
        ...ws,
        listAcrossTenants: async (p) => ({ ...(await ws.listAcrossTenants!(p)), nextCursor: null })
      }),
      'w.across.tenants',
      'one row at a time reaches every row once'
    ],
    [
      'an across-tenants list whose second page does not end',
      (ws) => ({
        ...ws,
        listAcrossTenants: async (p) => {
          const page = await ws.listAcrossTenants!(p)
          return p.cursor === undefined ? page : { ...page, nextCursor: 'again' }
        }
      }),
      'w.across.tenants',
      'the second page ends the walk'
    ],
    [
      'an across-tenants list that keeps one row per workspace id',
      (ws) => ({
        ...ws,
        listAcrossTenants: async (p) => {
          const page = await ws.listAcrossTenants!(p)
          const seen = new Set<string>()
          return {
            ...page,
            items: page.items.filter((r) => !seen.has(r.workspace.id) && seen.add(r.workspace.id))
          }
        }
      }),
      'w.across.tenants',
      'though they hold one workspace id'
    ],
    [
      'an across-tenants list that reports no member',
      (ws) => ({
        ...ws,
        listAcrossTenants: async (p) => {
          const page = await ws.listAcrossTenants!(p)
          return { ...page, items: page.items.map((r) => ({ ...r, memberCount: 0 })) }
        }
      }),
      'w.across.tenants',
      'the size and owner of each tenant on one page'
    ],
    [
      'an across-tenants list that reports no member on a page of one row',
      (ws) => ({
        ...ws,
        listAcrossTenants: async (p) => {
          const page = await ws.listAcrossTenants!(p)
          const one = page.items.length === 1
          return {
            ...page,
            items: page.items.map((r) => (one ? { ...r, memberCount: 0 } : r))
          }
        }
      }),
      'w.across.tenants',
      'each row carries the size and owner of its own tenant'
    ],
    [
      'an across-tenants count of no tenant',
      withCountAcross((c) => ({ ...c, tenants: 0, total: 0 })),
      'w.across.tenants',
      'the count spans tenants'
    ],
    [
      'an across-tenants count of one tenant',
      withCountAcross((c) => ({ ...c, tenants: 1 })),
      'w.across.tenants',
      'the count spans tenants'
    ],
    [
      'an across-tenants count of no workspace',
      withCountAcross((c) => ({ ...c, total: 0 })),
      'w.across.tenants',
      'the count spans tenants'
    ]
  ])('fails on %s with the sentence of the check', async (_name, wrap, caseName, sentence) => {
    const report = await runWorkspaceDirectoryConformance(adapterOver(wrap), { requireAll: true })

    const result = report.results.find((r) => r.name === caseName)
    expect(result?.status).toBe('failed')
    expect(result?.error).toContain(sentence)
  })

  // Scenario: a list whose cursor never ends. Expected: the walk stops after exactly fifty pages and says so.
  it('stops a list that never ends after exactly fifty pages', async () => {
    let calls = 0
    const adapter = adapterOver(
      withList(async (ws, p) => {
        calls += 1
        return { ...(await ws.list!(p)), nextCursor: 'again' }
      })
    )
    const first = workspaceDirectoryConformanceCases(adapter, { requireAll: true })[0]

    const thrown: unknown = await first?.run().catch((e: unknown) => e)

    expect((thrown as Error).message).toBe(
      'a list never ended: 50 pages and a cursor still returned'
    )
    expect(calls).toBe(50)
  })

  // Scenario: the report of a passing run. Expected: every case counted as passed, none failed or skipped.
  it('counts a passing run', async () => {
    const report = await runWorkspaceDirectoryConformance(
      adapterOver((ws) => ws),
      {
        requireAll: true
      }
    )

    expect([report.passed, report.failed, report.skipped]).toEqual([
      workspaceDirectoryCaseNames.length,
      0,
      0
    ])
  })

  // Scenario: a case run on an adapter without the methods under `requireAll`. Expected: it says which
  // method is missing and keeps the skip as the cause.
  it('names the missing method and keeps the skip as the cause under requireAll', async () => {
    const bare = (ws: IWorkspaceRepository): IWorkspaceRepository => {
      const { list, ...rest } = ws
      void list
      return rest
    }
    const first = workspaceDirectoryConformanceCases(adapterOver(bare), { requireAll: true })[0]

    const thrown: unknown = await first?.run().catch((e: unknown) => e)

    expect(thrown).toBeInstanceOf(Error)
    expect((thrown as Error).message).toBe(
      'the adapter does not provide a method this case reads: needs `list`'
    )
    expect((thrown as Error).cause).toBeInstanceOf(WorkspaceCaseSkipped)
  })

  // Scenario: a repository that throws something that is not an Error. Expected: reported as text.
  it('reports a thrown value that is not an Error as text', async () => {
    const report = await runWorkspaceDirectoryConformance(
      adapterOver((ws) => ({
        ...ws,
        count: async () => {
          const thrown: unknown = 'plain text'
          throw thrown
        }
      }))
    )

    expect(report.results.find((r) => r.name === 'w.count.by-status')?.error).toBe('plain text')
  })

  // Scenario: the cases registered under a host's own runner. Expected: one per rule, in order.
  it('registers one case per rule', () => {
    const cases = workspaceDirectoryConformanceCases(adapterOver((ws) => ws))

    expect(cases.map((c) => c.name)).toEqual([...workspaceDirectoryCaseNames])
  })
})
