/**
 * Unit tests for {@link AccountDeletionService.readStatus}.
 *
 * The read answers what a deletion would meet before the caller tries it: whether one is pending
 * and which workspaces would refuse it. It writes nothing and asks for no re-proof.
 *
 * @layer Service
 */

import { AccountDeletionService } from './account-deletion.service'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const CALLER = { sub: 'user-1', tenantId: 'tenant-1', sid: 'sid-1' }

/** What the sole-owner read answers: the rows, and whether it reached the store's last page. */
function scan<T>(rows: T[], complete = true): { rows: T[]; complete: boolean } {
  return { rows, complete }
}

const BLOCKING = [
  { id: 'ws-1', name: 'Acme', status: 'active' as const },
  { id: 'ws-2', name: 'Side project', status: 'suspended' as const }
]

function build(memberships: { soleOwnedBlocking: jest.Mock } | undefined): {
  service: AccountDeletionService
  userRepo: { findById: jest.Mock; delete: jest.Mock }
  reauthentication: { assertReauthenticated: jest.Mock }
  hooks: { beforeAccountDeletion: jest.Mock; afterAccountDeletion: jest.Mock }
} {
  const userRepo = { findById: jest.fn(), delete: jest.fn() }
  const reauthentication = { assertReauthenticated: jest.fn() }
  const hooks = { beforeAccountDeletion: jest.fn(), afterAccountDeletion: jest.fn() }
  const service = new AccountDeletionService(
    { hmacKey: 'k' } as never,
    userRepo as never,
    {} as never,
    reauthentication as never,
    {} as never,
    {} as never,
    hooksRefOf(hooks),
    memberships as never,
    undefined,
    undefined,
    { settle: jest.fn(async () => undefined) } as never
  )
  return { service, userRepo, reauthentication, hooks }
}

describe('AccountDeletionService.readStatus', () => {
  // Scenario: the account solely owns two workspaces. Expected: both are listed with id, name and
  // status, the status is `none` and no date is held. Why: a screen shows what blocks a deletion
  // before the user tries, and no scheduled state exists to report.
  it('lists the workspaces that would refuse the deletion', async () => {
    const memberships = { soleOwnedBlocking: jest.fn(async () => scan(BLOCKING)) }
    const { service } = build(memberships)

    await expect(service.readStatus(CALLER)).resolves.toEqual({
      status: 'none',
      deleteAfter: null,
      graceDays: 0,
      blockingWorkspaces: BLOCKING
    })
  })

  // Scenario: the account solely owns one more workspace than a page lists. Expected: the listing
  // holds the first 100 and no more. Why: the read the status shares with the deletion plan keeps
  // one extra row to know that more exist, and the screen must not show it.
  it('lists at most 100 blocking workspaces', async () => {
    const owned = Array.from({ length: 101 }, (_, index) => ({
      id: `ws-${index}`,
      name: `Workspace ${index}`,
      status: 'active' as const
    }))
    const { service } = build({ soleOwnedBlocking: jest.fn(async () => scan(owned)) })

    const status = await service.readStatus(CALLER)

    expect(status.blockingWorkspaces).toEqual(owned.slice(0, 100))
  })

  // Scenario: the read is made for the caller. Expected: the listing is asked about the caller's
  // own tenant and account. Why: nothing in the request names an account, so a swapped pair would
  // list another account's workspaces.
  it("asks about the token's own tenant and account", async () => {
    const memberships = { soleOwnedBlocking: jest.fn(async () => scan([])) }
    const { service } = build(memberships)

    await service.readStatus(CALLER)

    expect(memberships.soleOwnedBlocking).toHaveBeenCalledTimes(1)
    expect(memberships.soleOwnedBlocking).toHaveBeenCalledWith('tenant-1', 'user-1')
  })

  // Scenario: the workspace layer is not configured. Expected: an empty list. Why: with no
  // workspaces nothing can block a deletion, and the answer must not throw for lack of a service.
  it('answers an empty list when workspaces are not enabled', async () => {
    const { service } = build(undefined)

    await expect(service.readStatus(CALLER)).resolves.toEqual({
      status: 'none',
      deleteAfter: null,
      graceDays: 0,
      blockingWorkspaces: []
    })
  })

  // Scenario: a read. Expected: no re-proof, no hook, no row written (the row is read, for its due date). Why: the route is a
  // plain GET behind the session, and a read that runs the deletion's steps would not be one.
  it('changes nothing and re-proves nothing', async () => {
    const memberships = { soleOwnedBlocking: jest.fn(async () => scan(BLOCKING)) }
    const { service, userRepo, reauthentication, hooks } = build(memberships)

    await service.readStatus(CALLER)

    expect(userRepo.delete).not.toHaveBeenCalled()
    expect(reauthentication.assertReauthenticated).not.toHaveBeenCalled()
    expect(hooks.beforeAccountDeletion).not.toHaveBeenCalled()
    expect(hooks.afterAccountDeletion).not.toHaveBeenCalled()
  })

  // Scenario: the store fails. Expected: the failure reaches the caller unchanged. Why: an empty
  // list on a failed read would tell a screen nothing blocks, and the delete would then refuse.
  it('does not turn a failed listing into an empty one', async () => {
    const memberships = {
      soleOwnedBlocking: jest.fn(async () => {
        throw new Error('store down')
      })
    }
    const { service } = build(memberships)

    await expect(service.readStatus(CALLER)).rejects.toThrow('store down')
  })
})
