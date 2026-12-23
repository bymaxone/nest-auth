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
import type { IWorkspaceRepository } from '../server/interfaces/workspace-repository.interface'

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
