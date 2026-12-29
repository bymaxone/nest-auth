/**
 * @fileoverview Tests for the receiver check of an ownership hand-over when the receiver's account
 * is scheduled for deletion.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { OWNER, build, code, detailsOf, member } from './__tests__/membership-service-harness'
import { CONTEXT, WORKSPACE_REF } from './__tests__/workspace-service-harness'

/** A user repository whose only read answers the given deletion date for the receiver. */
function usersWith(deletionScheduledAt: Date | null | undefined) {
  return { findById: jest.fn().mockResolvedValue({ id: 'u2', deletionScheduledAt }) }
}

describe('MembershipService: a receiver whose account is scheduled for deletion', () => {
  // Scenario: an active member whose row carries a due date.
  // Expected: the hand-over is refused as a validation error naming userId, and nothing is written.
  it('refuses the receiver and writes nothing', async () => {
    const users = usersWith(new Date('2026-12-30T00:00:00Z'))
    const { service, memberships } = build(true, false, users)
    memberships['find']?.mockResolvedValue(member('u2', 'viewer'))

    expect(await code(service.transferOwnership(WORKSPACE_REF, OWNER, 'u2', null, CONTEXT))).toBe(
      AUTH_ERROR_CODES.VALIDATION
    )
    expect(users.findById).toHaveBeenCalledWith({ id: 'u2', tenantId: WORKSPACE_REF.tenantId })
    expect(memberships['transferOwnership']).not.toHaveBeenCalled()
  })

  it('refuses in neutral words that do not name the deletion', async () => {
    const { service, memberships } = build(true, false, usersWith(new Date()))
    memberships['find']?.mockResolvedValue(member('u2', 'viewer'))

    const details = await detailsOf(service.assertTransferTarget(WORKSPACE_REF, 'u2'))

    expect(details).toEqual([
      { field: 'userId', message: 'userId cannot receive the ownership of this workspace' }
    ])
    // A person's plan to delete their account is not the workspace owner's to learn.
    expect(JSON.stringify(details)).not.toMatch(/schedul|delet/i)
  })

  // Scenario: no date, a null date, or a row from an adapter that omits the column.
  // Expected: the receiver is accepted, as before.
  it.each([[null], [undefined]])('accepts a receiver whose date is %p', async (date) => {
    const { service, memberships } = build(true, false, usersWith(date))
    memberships['find']?.mockResolvedValue(member('u2', 'viewer'))

    await expect(service.assertTransferTarget(WORKSPACE_REF, 'u2')).resolves.toBeUndefined()
  })

  it('accepts a receiver whose account row is gone from the read', async () => {
    const { service, memberships } = build(true, false, {
      findById: jest.fn().mockResolvedValue(null)
    })
    memberships['find']?.mockResolvedValue(member('u2', 'viewer'))

    await expect(service.assertTransferTarget(WORKSPACE_REF, 'u2')).resolves.toBeUndefined()
  })

  it('does not read the account of a receiver who is not an active member', async () => {
    const users = usersWith(new Date())
    const { service, memberships } = build(true, false, users)
    memberships['find']?.mockResolvedValue(member('u2', 'viewer', 'suspended'))

    expect(await code(service.assertTransferTarget(WORKSPACE_REF, 'u2'))).toBe(
      AUTH_ERROR_CODES.VALIDATION
    )
    expect(users.findById).not.toHaveBeenCalled()
  })
})
