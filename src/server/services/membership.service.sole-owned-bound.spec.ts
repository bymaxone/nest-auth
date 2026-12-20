/**
 * @fileoverview Tests for the bound on the sole-owner read: it ends after a fixed number of pages
 * and refuses a store that hands back a cursor it already gave, so a host store cannot hold a
 * request open.
 *
 * @layer Test
 */

import { build, code } from './__tests__/membership-service-harness'
import { workspaceRow } from './__tests__/workspace-service-harness'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { MAX_SOLE_OWNED_PAGES } from './membership.service'

describe('MembershipService.soleOwnedBlocking bound', () => {
  it('stops after MAX_SOLE_OWNED_PAGES pages when every item is filtered out and the cursor never ends', async () => {
    const { service, memberships } = build()
    let page = 0
    memberships['listSoleOwned']?.mockImplementation(async () => {
      page += 1
      return {
        items: [workspaceRow({ id: `w${page}`, status: 'pending_deletion' })],
        nextCursor: `c${page}`
      }
    })

    await expect(service.soleOwnedBlocking('t1', 'u9')).resolves.toEqual([])

    expect(memberships['listSoleOwned']).toHaveBeenCalledTimes(MAX_SOLE_OWNED_PAGES)
  })

  it('keeps what it collected when the page limit ends the read', async () => {
    const { service, memberships } = build()
    let page = 0
    memberships['listSoleOwned']?.mockImplementation(async () => {
      page += 1
      return {
        items: [
          workspaceRow({ id: `w${page}`, status: page === 2 ? 'active' : 'pending_deletion' })
        ],
        nextCursor: `c${page}`
      }
    })

    const blocking = await service.soleOwnedBlocking('t1', 'u9')

    expect(blocking.map((workspace) => workspace.id)).toEqual(['w2'])
  })

  it('refuses a cursor the store already returned', async () => {
    const { service, memberships } = build()
    memberships['listSoleOwned']?.mockResolvedValue({
      items: [workspaceRow({ id: 'w1', status: 'pending_deletion' })],
      nextCursor: 'same'
    })

    await expect(code(service.soleOwnedBlocking('t1', 'u9'))).resolves.toBe(
      AUTH_ERROR_CODES.INTERNAL
    )
    expect(memberships['listSoleOwned']).toHaveBeenCalledTimes(2)
  })

  it('reads exactly MAX_SOLE_OWNED_PAGES pages when the last one ends the list', async () => {
    const { service, memberships } = build()
    let page = 0
    memberships['listSoleOwned']?.mockImplementation(async () => {
      page += 1
      return {
        items: [workspaceRow({ id: `w${page}`, status: 'deleted' })],
        nextCursor: page === MAX_SOLE_OWNED_PAGES ? null : `c${page}`
      }
    })

    await expect(service.soleOwnedBlocking('t1', 'u9')).resolves.toEqual([])

    expect(memberships['listSoleOwned']).toHaveBeenCalledTimes(MAX_SOLE_OWNED_PAGES)
  })
})
