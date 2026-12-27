/**
 * @fileoverview Tests for `WorkspaceMemberIdentityService`: who sees which address, which accounts
 * are accepted, and how many reads are in flight at once.
 *
 * @layer Test
 */

import type { WorkspaceOptions } from '../interfaces/workspace-options.interface'
import type { SafeAuthUser } from '../interfaces/user-repository.interface'
import { MAX_IN_FLIGHT } from '../utils/bounded-all'
import { member } from './__tests__/membership-service-harness'
import { WORKSPACE_REF, workspaceOptions } from './__tests__/workspace-service-harness'
import type { MembershipService } from './membership.service'
import { WorkspaceMemberIdentityService } from './workspace-member-identity.service'

const OWNER = { userId: 'owner-1', role: 'owner' }
const VIEWER = { userId: 'viewer-1', role: 'viewer' }

function account(id: string, tenantId = 't1'): SafeAuthUser {
  return { id, tenantId, name: `Name ${id}`, email: `${id}@example.com` } as SafeAuthUser
}

interface Rig {
  service: WorkspaceMemberIdentityService
  listMembers: jest.Mock
  findById: jest.Mock
  findManyByIds: jest.Mock | undefined
}

function build(
  rows: string[],
  extra: Partial<WorkspaceOptions> = {},
  batch?: (ids: readonly string[]) => SafeAuthUser[]
): Rig {
  const listMembers = jest.fn().mockResolvedValue({
    items: rows.map((id) => member(id, 'viewer')),
    nextCursor: 'next'
  })
  const findById = jest.fn(({ id }: { id: string }) => Promise.resolve(account(id)))
  const users: Record<string, jest.Mock> = { findById }
  let findManyByIds: jest.Mock | undefined
  if (batch !== undefined) {
    findManyByIds = jest.fn(({ ids }: { ids: readonly string[] }) => Promise.resolve(batch(ids)))
    users['findManyByIds'] = findManyByIds
  }
  const service = new WorkspaceMemberIdentityService(
    { listMembers } as Partial<MembershipService> as MembershipService,
    users as never,
    workspaceOptions(extra)
  )
  return { service, listMembers, findById, findManyByIds }
}

describe('WorkspaceMemberIdentityService', () => {
  // Scenario: a page with no member. Expected: no account is asked for, by batch or by id. Why: a host
  // that builds its batch query with `IN ()` must never be handed an empty list.
  it('asks for no account when the page is empty', async () => {
    const { service, findById, findManyByIds } = build([], {}, (ids) =>
      ids.map((id) => account(id))
    )

    const page = await service.listMembers(WORKSPACE_REF, VIEWER)

    expect(page.items).toEqual([])
    expect(findManyByIds).not.toHaveBeenCalled()
    expect(findById).not.toHaveBeenCalled()
  })

  it('refuses to build without the workspace options', () => {
    const options = { ...workspaceOptions(), workspaces: undefined }

    expect(
      () =>
        new WorkspaceMemberIdentityService({} as MembershipService, {} as never, options as never)
    ).toThrow('needs workspaces.enabled')
  })

  describe('who sees an address', () => {
    it('shows every address to a reader who manages members', async () => {
      const { service } = build(['a', 'b'])

      const page = await service.listMembers(WORKSPACE_REF, OWNER, { cursor: 'c' })

      expect(page.items.map((row) => row.email)).toEqual(['a@example.com', 'b@example.com'])
      expect(page.nextCursor).toBe('next')
    })

    it('hides the others from a reader who does not, and keeps their own', async () => {
      const { service } = build(['a', 'viewer-1'])

      const page = await service.listMembers(WORKSPACE_REF, VIEWER)

      expect(page.items.map((row) => row.email)).toEqual([null, 'viewer-1@example.com'])
      expect(page.items.map((row) => row.name)).toEqual(['Name a', 'Name viewer-1'])
    })

    it('shows every address to every reader when the host opens them to members', async () => {
      const { service } = build(['a'], { memberEmailVisibility: 'members' })

      const page = await service.listMembers(WORKSPACE_REF, VIEWER)

      expect(page.items[0]?.email).toBe('a@example.com')
    })

    it('keeps them hidden when the host names the default', async () => {
      const { service } = build(['a'], { memberEmailVisibility: 'managers' })

      const page = await service.listMembers(WORKSPACE_REF, VIEWER)

      expect(page.items[0]?.email).toBeNull()
    })
  })

  describe('which accounts are accepted', () => {
    it('keeps a member whose account is gone, with an empty name and no address', async () => {
      const { service, findById } = build(['gone'])
      findById.mockResolvedValue(null)

      const page = await service.listMembers(WORKSPACE_REF, OWNER)

      expect(page.items).toEqual([{ member: member('gone', 'viewer'), name: '', email: null }])
    })

    // Scenario: the batch method answers whole account rows, credentials included, as `IUserRepository` lets it.
    // Expected: a page row carries the member, a name and an address, and nothing else of the account.
    it('keeps the credentials of a batch row out of the page', async () => {
      const { service } = build(['a'], {}, (ids) =>
        ids.map((id) => ({ ...account(id), passwordHash: 'hash-value', mfaSecret: 'secret-value' }))
      )

      const page = await service.listMembers(WORKSPACE_REF, OWNER)

      expect(page.items).toEqual([
        { member: member('a', 'viewer'), name: 'Name a', email: 'a@example.com' }
      ])
      expect(JSON.stringify(page)).not.toMatch(/hash-value|secret-value/)
    })

    it('ignores an account of another tenant that a batch read returned', async () => {
      const { service } = build(['a'], {}, () => [account('a', 'other')])

      const page = await service.listMembers(WORKSPACE_REF, OWNER)

      expect(page.items[0]).toMatchObject({ name: '', email: null })
    })

    it('ignores an account nobody asked for', async () => {
      const { service } = build(['a'], {}, () => [account('stranger'), account('a')])

      const page = await service.listMembers(WORKSPACE_REF, OWNER)

      expect(page.items).toHaveLength(1)
      expect(page.items[0]).toMatchObject({ name: 'Name a' })
    })
  })

  describe('how the accounts are read', () => {
    it('asks the batch method once, with the tenant and each id once', async () => {
      const { service, findById, findManyByIds } = build(['a', 'a', 'b'], {}, (ids) =>
        ids.map((id) => account(id))
      )

      await service.listMembers(WORKSPACE_REF, OWNER)

      expect(findManyByIds).toHaveBeenCalledTimes(1)
      expect(findManyByIds).toHaveBeenCalledWith({ tenantId: 't1', ids: ['a', 'b'] })
      expect(findById).not.toHaveBeenCalled()
    })

    it('falls back to one read per member, scoped by tenant', async () => {
      const { service, findById } = build(['a', 'b'])

      await service.listMembers(WORKSPACE_REF, OWNER)

      expect(findById.mock.calls.map(([params]) => params)).toEqual([
        { id: 'a', tenantId: 't1' },
        { id: 'b', tenantId: 't1' }
      ])
    })

    it('never has more than the bound in flight in the fallback', async () => {
      const ids = Array.from({ length: MAX_IN_FLIGHT * 2 + 3 }, (_, index) => `u${index}`)
      const { service, findById } = build(ids)
      let inFlight = 0
      let peak = 0
      findById.mockImplementation(async ({ id }: { id: string }) => {
        inFlight += 1
        peak = Math.max(peak, inFlight)
        await new Promise((resolve) => setImmediate(resolve))
        inFlight -= 1
        return account(id)
      })

      const page = await service.listMembers(WORKSPACE_REF, OWNER)

      expect(page.items).toHaveLength(ids.length)
      expect(peak).toBe(MAX_IN_FLIGHT)
    })
  })
})
