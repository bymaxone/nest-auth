/**
 * @fileoverview Tests for the bound on the sole-owner read: it ends after a fixed number of pages
 * and refuses a store that hands back a cursor it already gave, so a host store cannot hold a
 * request open.
 *
 * @layer Test
 */

import { build, code, detailsOf } from './__tests__/membership-service-harness'
import { CONTEXT, workspaceRow } from './__tests__/workspace-service-harness'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { MAX_PAGE_SIZE, MAX_SOLE_OWNED_PAGES } from './membership.service'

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

    await expect(service.soleOwnedBlocking('t1', 'u9')).resolves.toEqual({
      rows: [],
      complete: false
    })

    expect(memberships['listSoleOwned']).toHaveBeenCalledTimes(MAX_SOLE_OWNED_PAGES)
  })

  it('asks the store to leave workspaces pending deletion out, so the pages it reads are not spent on them', async () => {
    const { service, memberships } = build()

    await service.soleOwnedBlocking('t1', 'u9')

    expect(memberships['listSoleOwned']).toHaveBeenCalledWith(
      expect.objectContaining({ excludeStatuses: ['pending_deletion'] })
    )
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

    expect(blocking.rows.map((workspace) => workspace.id)).toEqual(['w2'])
    expect(blocking.complete).toBe(false)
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

    await expect(service.soleOwnedBlocking('t1', 'u9')).resolves.toEqual({
      rows: [],
      complete: true
    })

    expect(memberships['listSoleOwned']).toHaveBeenCalledTimes(MAX_SOLE_OWNED_PAGES)
  })

  it('reads one row past a full page, so a caller can tell that more exist, and stops there', async () => {
    const { service, memberships } = build()
    let page = 0
    memberships['listSoleOwned']?.mockImplementation(async () => {
      page += 1
      return {
        items: Array.from({ length: MAX_PAGE_SIZE }, (_, index) =>
          workspaceRow({ id: `w${page}-${index}`, status: 'active' })
        ),
        nextCursor: `c${page}`
      }
    })

    const blocking = await service.soleOwnedBlocking('t1', 'u9')

    expect(blocking.rows).toHaveLength(MAX_PAGE_SIZE + 1)
    expect(blocking.rows[MAX_PAGE_SIZE]?.id).toBe('w2-0')
    expect(memberships['listSoleOwned']).toHaveBeenCalledTimes(2)
  })

  it('answers exactly a full page, with no extra row, when the account owns exactly that many', async () => {
    const { service, memberships } = build()
    memberships['listSoleOwned']?.mockResolvedValue({
      items: Array.from({ length: MAX_PAGE_SIZE }, (_, index) =>
        workspaceRow({ id: `w${index}`, status: 'active' })
      ),
      nextCursor: null
    })

    const blocking = await service.soleOwnedBlocking('t1', 'u9')

    expect(blocking.rows).toHaveLength(MAX_PAGE_SIZE)
    expect(blocking.complete).toBe(true)
  })

  it('names at most a full page of workspaces when a removal is refused for owning more', async () => {
    const { service, memberships } = build()
    memberships['listSoleOwned']?.mockResolvedValue({
      items: Array.from({ length: MAX_PAGE_SIZE + 1 }, (_, index) =>
        workspaceRow({ id: `w${index}`, status: 'active' })
      ),
      nextCursor: null
    })

    const details = (await detailsOf(service.removeAllForUser('t1', 'u9', null, CONTEXT))) as {
      workspaces: unknown[]
    }

    expect(details.workspaces).toHaveLength(MAX_PAGE_SIZE)
  })
})
