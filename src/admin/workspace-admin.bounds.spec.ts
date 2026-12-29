/**
 * @fileoverview The edges of what the workspace administration accepts and answers: the shape of a filter, a page
 * or a reference, the rows a host answers, the config report and the lookups that may come back empty.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '@bymax-one/nest-auth'
import {
  readPageRequest,
  readWorkspaceFilters,
  readWorkspaceRef,
  WORKSPACE_STATUSES
} from './workspace-admin-input'
import { readWorkspaceRow } from './workspace-admin-rows'
import { codeOf, DASH, ROW, setup, WORKSPACE } from './__tests__/workspace-admin.fixtures'

const now = (work: () => unknown): Promise<unknown> => codeOf(Promise.resolve().then(work))

describe('workspace administration bounds', () => {
  describe('the shape of what a caller sends', () => {
    // Scenario: a filter, a page or a reference that is not an object. Expected: auth.validation, never a
    // TypeError from reading a field of null.
    it.each([
      ['a filter', readWorkspaceFilters],
      ['a page', readPageRequest],
      ['a reference', readWorkspaceRef]
    ] as const)('refuses %s that is null or a string', async (_name, read) => {
      await expect(now(() => read(null as never))).resolves.toBe(AUTH_ERROR_CODES.VALIDATION)
      await expect(now(() => read('text' as never))).resolves.toBe(AUTH_ERROR_CODES.VALIDATION)
    })

    // Scenario: statuses that are no array. Expected: auth.validation, never a TypeError from iterating them.
    it('refuses statuses that are an object with a length', async () => {
      await expect(
        now(() => readWorkspaceFilters({ statuses: { length: 1 } as never }))
      ).resolves.toBe(AUTH_ERROR_CODES.VALIDATION)
    })

    // Scenario: statuses of none, and of every state. Expected: none is refused, every state is accepted.
    it('refuses an empty statuses list and accepts one of every state', async () => {
      await expect(now(() => readWorkspaceFilters({ statuses: [] }))).resolves.toBe(
        AUTH_ERROR_CODES.VALIDATION
      )

      expect(readWorkspaceFilters({ statuses: [...WORKSPACE_STATUSES] }).statuses).toEqual([
        ...WORKSPACE_STATUSES
      ])
    })
  })

  describe('the rows a host answers', () => {
    const row = (over: Record<string, unknown>): unknown => ({ ...ROW, ...over })
    const workspace = (over: Record<string, unknown>): unknown =>
      row({ workspace: { ...WORKSPACE, ...over } })

    // Scenario: a creation date of null, a status the list does not name, and a status that is no string.
    // Expected: auth.internal each time; `new Date(null)` would otherwise read as 1970.
    it.each([
      ['a null creation date', workspace({ createdAt: null })],
      ['an undefined creation date', workspace({ createdAt: undefined })],
      ['an unknown status', workspace({ status: 'archived' })],
      ['a numeric status', workspace({ status: 1 })],
      ['a null status', workspace({ status: null })]
    ])('refuses %s', async (_name, item) => {
      await expect(now(() => readWorkspaceRow(item, undefined))).resolves.toBe(
        AUTH_ERROR_CODES.INTERNAL
      )
    })

    // Scenario: exactly three owners, then four. Expected: three are read, four are refused.
    it('accepts the owner bound and refuses one above it', async () => {
      const owners = (n: number): unknown =>
        row({ ownerUserIds: Array.from({ length: n }, (_v, i) => `u${i}`), ownerCount: n })

      expect(readWorkspaceRow(owners(3), undefined).ownerUserIds).toHaveLength(3)
      await expect(now(() => readWorkspaceRow(owners(4), undefined))).resolves.toBe(
        AUTH_ERROR_CODES.INTERNAL
      )
    })
  })

  describe('the service', () => {
    // Scenario: a repository with one of the two directory methods. Expected: the directory is not configured.
    it.each([['list'], ['count']])('reports no directory without `%s`', (missing) => {
      const { service } = setup({ repo: { [missing]: undefined } })

      expect(service.describeConfig().isDirectoryConfigured).toBe(false)
    })

    // Scenario: the workspace lookup, and the owner lookup, answer undefined or null. Expected: not found for
    // the workspace, and an owner kept by id for the user.
    it.each([[undefined], [null]])(
      'answers not found for a workspace read as %s',
      async (found) => {
        const { service } = setup({ repo: { findById: jest.fn().mockResolvedValue(found) } })
        const ref = { tenantId: 't1', workspaceId: 'w1' }

        await expect(codeOf(service.listMembers(ref, DASH))).resolves.toBe(
          AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND
        )
        await expect(codeOf(service.listPendingInvitations(ref, DASH))).resolves.toBe(
          AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND
        )
      }
    )

    it.each([[undefined], [null]])('keeps an owner whose user is read as %s', async (user) => {
      const { service, users } = setup()
      users.findById.mockResolvedValue(user)

      const page = await service.listWorkspaces({ tenantId: 't1' }, DASH)

      expect(page.items[0]?.owners).toEqual([
        { userId: 'u1', name: '', email: '' },
        { userId: 'u2', name: '', email: '' }
      ])
    })
  })
})
