/**
 * @fileoverview The rows of a page: one field of the wrong type makes a row malformed, and a malformed row is left out.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { MEMBER, QUERY, record, rig } from './auth-events-admin.rig.spec'

describe('the rows of a page', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each([
    ['an id that is not text', { id: 7 }],
    ['an instant that is not text', { at: 7 }],
    ['an instant that does not parse', { at: 'yesterday' }],
    ['a type outside the vocabulary', { type: 'nope' }],
    ['a plane that does not exist', { plane: 'tenant' }],
    ['a tenant that is not text', { tenantId: 7 }],
    ['a user that is not text or null', { userId: 7 }],
    ['an email that is not text or null', { email: 7 }],
    ['a reason that is not text or null', { reason: 7 }],
    ['an address that is not text', { ip: null }],
    ['an agent that is not text', { userAgent: null }],
    ['a session family that is not text or null', { sessionFamily: 7 }],
    ['a way that is not in the list', { via: 'telepathy' }]
  ])('leaves out a row with %s and counts it', async (_name, over) => {
    const r = rig({ items: [{ ...record(1), ...over }, record(2)] })
    const page = await r.service.listEvents(QUERY, MEMBER)
    expect(page.items.map((item) => item.id)).toEqual(['e2'])
    expect(r.seen[1]).toMatchObject({ details: { returned: 1, dropped: 1 } })
  })

  it('keeps a row whose optional fields are null, and one whose way is in the list', async () => {
    const r = rig({
      items: [
        record(1, { userId: null, email: null, reason: null, sessionFamily: null, via: null }),
        record(2, { via: 'password' })
      ]
    })
    const page = await r.service.listEvents(QUERY, MEMBER)
    expect(page.items.map((item) => item.via)).toEqual([null, 'password'])
  })
})
