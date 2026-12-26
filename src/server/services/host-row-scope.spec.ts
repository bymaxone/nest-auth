/**
 * @fileoverview A repository that answers with a row outside the request: the library drops it, silently.
 *
 * Every method of a host repository that returns rows is listed from the contract tables in
 * `repository-contracts.ts`, not from a list kept here, and each one must either run a foreign-row case below or
 * carry the reason it does not. A method added to a port with neither fails the family test.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import type { StoredWorkspaceAuditEvent } from '../interfaces/workspace-audit-repository.interface'
import * as contracts from '../utils/repository-contracts'
import { inWorkspace, ownMembership } from '../utils/host-scope'
import { build as buildMemberships, code, member } from './__tests__/membership-service-harness'
import {
  NOW,
  WORKSPACE_REF,
  workspaceOptions,
  workspaceRow
} from './__tests__/workspace-service-harness'
import { WorkspaceAuditService } from './workspace-audit.service'
import { WorkspaceMemberIdentityService } from './workspace-member-identity.service'

const OWNER = { userId: 'owner-1', role: 'owner' }
const FOREIGN_TENANT = { ...WORKSPACE_REF, tenantId: 't2' }
const FOREIGN_WORKSPACE = { ...WORKSPACE_REF, workspaceId: 'w2' }

function event(
  id: string,
  scope: { tenantId: string; workspaceId: string }
): StoredWorkspaceAuditEvent {
  return {
    ...scope,
    id,
    at: '2026-01-09T10:00:00.000Z',
    type: 'workspace.renamed',
    actorUserId: 'a'
  }
}

function audit(items: StoredWorkspaceAuditEvent[]): {
  service: WorkspaceAuditService
  list: jest.Mock
  listForTenant: jest.Mock
} {
  const page = { items, nextCursor: 'more' }
  const list = jest.fn().mockResolvedValue(page)
  const listForTenant = jest.fn().mockResolvedValue({
    items: items.map((e) => ({ ...e, workspaceName: 'Acme' })),
    nextCursor: 'more'
  })
  const users = { findById: jest.fn().mockResolvedValue(null) }
  const service = new WorkspaceAuditService(
    { list, listForTenant } as never,
    users as never,
    workspaceOptions()
  )
  return { service, list, listForTenant }
}

describe('a row outside the request is dropped', () => {
  let logged: jest.SpyInstance[]
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW })
    logged = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
    )
  })
  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  const silent = (): void => {
    for (const spy of logged) expect(spy).not.toHaveBeenCalled()
  }

  const CASES: Record<string, () => Promise<void>> = {
    // Scenario: the trail of one workspace comes back with a row of another tenant and one of another workspace.
    // Expected: only the workspace's own row, and the cursor resumes after the last row KEPT, never after a dropped one.
    'WORKSPACE_AUDIT_REPOSITORY_CONTRACT.list': async () => {
      const own = event('e1', WORKSPACE_REF)
      const { service, list } = audit([
        own,
        event('e2', FOREIGN_TENANT),
        event('e3', FOREIGN_WORKSPACE)
      ])

      const page = await service.list(WORKSPACE_REF, OWNER)
      await service.list(WORKSPACE_REF, OWNER, { cursor: page.nextCursor as string })

      expect(page.items.map((item) => item.id)).toEqual(['e1'])
      expect(list.mock.calls[1]?.[0]).toMatchObject({ after: { at: own.at, id: 'e1' } })
      silent()
    },
    // Scenario: the trail of a tenant comes back with a row of another tenant. Expected: dropped, cursor as above.
    'WORKSPACE_AUDIT_REPOSITORY_CONTRACT.listForTenant': async () => {
      const { service, listForTenant } = audit([
        event('e1', WORKSPACE_REF),
        event('e2', FOREIGN_TENANT)
      ])

      const page = await service.listForTenant({ tenantId: 't1' })
      await service.listForTenant({ tenantId: 't1', cursor: page.nextCursor as string })

      expect(page.items.map((item) => item.id)).toEqual(['e1'])
      expect(listForTenant.mock.calls[1]?.[0]).toMatchObject({ after: { id: 'e1' } })
      silent()
    },
    // Scenario: one member is asked for and the repository answers with another user, workspace or tenant.
    // Expected: absent, so the member is not found.
    'MEMBERSHIP_REPOSITORY_CONTRACT.find': async () => {
      for (const row of [
        { ...member('u2', 'viewer') },
        { ...member('u1', 'viewer'), workspaceId: 'w2' },
        { ...member('u1', 'viewer'), tenantId: 't2' }
      ]) {
        const { service, memberships } = buildMemberships()
        memberships['find']?.mockResolvedValue(row)

        expect(await code(service.getMember(WORKSPACE_REF, 'u1'))).toBe('auth.workspace_not_found')
        expect(await code(service.assertTransferTarget(WORKSPACE_REF, 'u1'))).toBe(
          'auth.validation'
        )
      }
      silent()
    },
    // Scenario: the members of a workspace come back with a row of another workspace and another tenant.
    // Expected: dropped, in the service and in the identity read that sits on it.
    'MEMBERSHIP_REPOSITORY_CONTRACT.listForWorkspace': async () => {
      const { service, memberships } = buildMemberships()
      memberships['listForWorkspace']?.mockResolvedValue({
        items: [
          member('u1', 'viewer'),
          { ...member('u2', 'viewer'), workspaceId: 'w2' },
          { ...member('u3', 'viewer'), tenantId: 't2' }
        ],
        nextCursor: 'next'
      })
      const users = { findById: jest.fn().mockResolvedValue(null) }
      const identities = new WorkspaceMemberIdentityService(
        service,
        users as never,
        workspaceOptions()
      )

      const listed = await service.listMembers(WORKSPACE_REF)
      const identified = await identities.listMembers(WORKSPACE_REF, OWNER)

      expect(listed.items.map((row) => row.userId)).toEqual(['u1'])
      expect(listed.nextCursor).toBe('next')
      expect(identified.items.map((row) => row.member.userId)).toEqual(['u1'])
      silent()
    },
    // Scenario: the caller's memberships come back with a row of another user, tenant, or a workspace that is not
    // the membership's own. Expected: dropped.
    'MEMBERSHIP_REPOSITORY_CONTRACT.listForUser': async () => {
      const mine = { ...member('u1', 'viewer'), workspace: workspaceRow() }
      const { service, memberships } = buildMemberships()
      memberships['listForUser']?.mockResolvedValue({
        items: [
          mine,
          { ...mine, userId: 'u2' },
          { ...mine, tenantId: 't2' },
          { ...mine, workspace: workspaceRow({ tenantId: 't2' }) },
          { ...mine, workspace: workspaceRow({ id: 'w2' }) }
        ],
        nextCursor: null
      })

      const page = await service.listMine('t1', 'u1')

      expect(page.items).toEqual([mine])
      silent()
    },
    // Scenario: the workspaces a member alone owns come back with one of another tenant. Expected: dropped from the
    // listing and from the workspaces that block an account deletion.
    'MEMBERSHIP_REPOSITORY_CONTRACT.listSoleOwned': async () => {
      const { service, memberships } = buildMemberships()
      memberships['listSoleOwned']?.mockResolvedValue({
        items: [workspaceRow({ id: 'w1' }), workspaceRow({ id: 'w9', tenantId: 't2' })],
        nextCursor: null
      })

      const listed = await service.listSoleOwnedWorkspaces('t1', 'u1')
      const blocked = await service.removeAllForUser('t1', 'u1', null, {} as never).then(
        () => 'ok',
        (error: {
          getResponse: () => { error: { details: { workspaces: Array<{ id: string }> } } }
        }) =>
          error
            .getResponse()
            .error.details.workspaces.map((w) => w.id)
            .join()
      )

      expect(listed.items.map((w) => w.id)).toEqual(['w1'])
      expect(blocked).toBe('w1')
      silent()
    }
  }

  // Why nothing is run for these: the reason is the whole entry, and it must be true of the code it names.
  const NO_CASE: Record<string, string> = {
    'WORKSPACE_AUDIT_REPOSITORY_CONTRACT.listAcrossTenants':
      "reads every tenant by design; each name is read inside the event's own tenant",
    'AUTH_EVENT_REPOSITORY_CONTRACT.list':
      'no production code reads this port yet: a reader must scope every row it returns',
    'AUTH_EVENT_REPOSITORY_CONTRACT.countByReason': 'an aggregate: no row is returned',
    'AUTH_EVENT_REPOSITORY_CONTRACT.countByIp': 'an aggregate: no row is returned',
    'MEMBERSHIP_REPOSITORY_CONTRACT.removeAllForUser':
      "the answer is the rows this call itself removed, not a read of the request's scope",
    'WORKSPACE_REPOSITORY_CONTRACT.list':
      'WorkspaceAdminService answers auth.internal for a row of another tenant (workspace-admin.service.spec.ts)',
    'WORKSPACE_REPOSITORY_CONTRACT.count': 'an aggregate: no row is returned',
    'WORKSPACE_REPOSITORY_CONTRACT.listAcrossTenants':
      'reads every tenant by design; WorkspaceAdminService checks each row against a given tenantIds',
    'WORKSPACE_REPOSITORY_CONTRACT.countAcrossTenants': 'an aggregate: no row is returned',
    'WORKSPACE_REPOSITORY_CONTRACT.createWithOwner':
      'a write: the answer is the row this call created',
    'WORKSPACE_REPOSITORY_CONTRACT.findById':
      'WorkspaceAccessService compares the workspace with the request (workspace-access.service.ts)',
    'USER_REPOSITORY_CONTRACT.findById':
      'the user reads have their own guard, utils/tenant-scoped.ts',
    'USER_REPOSITORY_CONTRACT.findByEmail':
      'the user reads have their own guard, utils/tenant-scoped.ts',
    'USER_REPOSITORY_CONTRACT.create': 'a write: the answer is the row this call created',
    'USER_REPOSITORY_CONTRACT.findByOAuthId':
      'the user reads have their own guard, utils/tenant-scoped.ts',
    'USER_REPOSITORY_CONTRACT.createWithOAuth': 'a write: the answer is the row this call created',
    'USER_REPOSITORY_CONTRACT.findManyByIds':
      'readTenantAccounts drops an account of another tenant',
    'USER_DIRECTORY_REPOSITORY_CONTRACT.list':
      'readRow in the admin subpath refuses a row of another tenant as auth.internal (account-admin-rows.ts)',
    'USER_DIRECTORY_REPOSITORY_CONTRACT.count': 'an aggregate: no row carries a tenant',
    'USER_DIRECTORY_REPOSITORY_CONTRACT.listAcrossTenants':
      'reads every tenant by design; readRow checks each row against the tenants it asked for',
    'USER_DIRECTORY_REPOSITORY_CONTRACT.countAcrossTenants':
      'an aggregate across every tenant by design',
    'PLATFORM_USER_REPOSITORY_CONTRACT.findById': 'a platform user belongs to no tenant',
    'PLATFORM_USER_REPOSITORY_CONTRACT.findByEmail': 'a platform user belongs to no tenant',
    'PLATFORM_USER_REPOSITORY_CONTRACT.create': 'a write: the answer is the row this call created',
    'PLATFORM_USER_REPOSITORY_CONTRACT.list': 'a platform user belongs to no tenant',
    'PLATFORM_USER_REPOSITORY_CONTRACT.count': 'an aggregate: no row carries a tenant',
    'API_KEY_REPOSITORY_CONTRACT.findById':
      "ApiKeyService compares the key's tenant with the caller's",
    'API_KEY_REPOSITORY_CONTRACT.create': 'a write: the answer is the row this call created',
    'API_KEY_REPOSITORY_CONTRACT.listByLabel':
      "ApiKeyService.listFor filters by the caller's tenant",
    'API_KEY_REPOSITORY_CONTRACT.list': "ApiKeyService.listFor filters by the caller's tenant"
  }

  /** Every `table.method` whose contract is a row or rows, read from the contract tables themselves. */
  function rowReturning(): string[] {
    return Object.entries(contracts)
      .filter(([name]) => name.endsWith('_REPOSITORY_CONTRACT'))
      .flatMap(([name, table]) =>
        Object.entries(table as Record<string, unknown>)
          .filter(([, contract]) => typeof contract !== 'string')
          .map(([method]) => `${name}.${method}`)
      )
  }

  // Scenario: the contract tables, which the compiler holds equal to the port interfaces. Expected: every
  // method that returns rows has a foreign-row case or a reason, and no entry names a method that is gone.
  it('has a foreign-row case or a reason for every method that returns rows', () => {
    const derived = rowReturning()

    expect(derived.length).toBeGreaterThan(20)
    expect(derived.filter((key) => !(key in CASES) && !(key in NO_CASE))).toEqual([])
    expect(
      [...Object.keys(CASES), ...Object.keys(NO_CASE)].filter((key) => !derived.includes(key))
    ).toEqual([])
    expect(Object.keys(CASES).filter((key) => key in NO_CASE)).toEqual([])
  })

  it.each(Object.keys(CASES))('%s', async (key) => {
    await CASES[key]?.()
  })
})

describe('host-scope', () => {
  it('knows a row of the workspace and the member that was asked for', () => {
    const row = member('u1', 'viewer')

    expect(inWorkspace(row, WORKSPACE_REF)).toBe(true)
    expect(inWorkspace({ ...row, tenantId: 't2' }, WORKSPACE_REF)).toBe(false)
    expect(inWorkspace({ ...row, workspaceId: 'w2' }, WORKSPACE_REF)).toBe(false)
    expect(ownMembership(row, WORKSPACE_REF, 'u1')).toBe(row)
    expect(ownMembership(row, WORKSPACE_REF, 'u2')).toBeNull()
    expect(ownMembership(null, WORKSPACE_REF, 'u1')).toBeNull()
  })
})
