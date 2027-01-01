/**
 * @fileoverview The rows of a page: one field of the wrong type makes a row malformed, and a malformed row is left out.
 *
 * @layer Test
 */

import { hmacSha256 } from '@bymax-one/nest-auth'
import { Logger } from '@nestjs/common'

import { KEY, MEMBER, QUERY, record, refusal, rig } from './auth-events-admin.rig.spec'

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
    ['a reason outside the vocabulary of its type', { reason: 'nope' }],
    ['a reason of another type', { type: 'login', reason: 'invalid_credentials' }],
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

  // Scenario: the types filter is sent and the store answers a well-formed row of another type, beside one that matches.
  // Expected: the other row is left out and counted; it is not dropped for a reason outside its vocabulary.
  it('applies the types filter on its own', async () => {
    const r = rig({ items: [record(1, { type: 'login', reason: null }), record(2)] })
    const page = await r.service.listEvents({ ...QUERY, types: ['login_failed'] }, MEMBER)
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

  // Scenario: one filter is sent and the store answers a row that breaks only that filter, beside one that satisfies it.
  // Expected: the first is left out and counted, the second is kept.
  it.each([
    ['reasons', { reasons: ['account_blocked'] }, { reason: 'account_blocked' }],
    ['userId', { userId: 'u9' }, { userId: 'u9' }],
    ['ip', { ip: '198.51.100.9' }, { ip: '198.51.100.9' }],
    ['sessionFamily', { sessionFamily: 'sf' }, { sessionFamily: 'sf' }],
    ['plane', { plane: 'platform' as const }, { plane: 'platform' as const }]
  ])('applies the %s filter on its own', async (_name, filter, satisfying) => {
    const r = rig({ items: [record(1), record(2, satisfying)] })
    const page = await r.service.listEvents({ ...QUERY, ...filter }, MEMBER)
    expect(page.items.map((item) => item.id)).toEqual(['e2'])
    expect(r.seen[1]).toMatchObject({ details: { returned: 1, dropped: 1 } })
  })

  it('matches the email filter against the stored address trimmed and in lower case', async () => {
    const r = rig({ items: [record(1, { email: '  Ana@Example.COM ' }), record(2)] })
    const page = await r.service.listEvents({ ...QUERY, email: 'ana@example.com' }, MEMBER)
    expect(page.items.map((item) => item.id)).toEqual(['e1'])
  })

  it('keeps a row at the instant `from` and leaves out one a millisecond before it', async () => {
    const r = rig({
      items: [
        record(1, { at: QUERY.from }),
        record(2, { at: new Date(Date.parse(QUERY.from) - 1).toISOString() })
      ]
    })
    const page = await r.service.listEvents(QUERY, MEMBER)
    expect(page.items.map((item) => item.id)).toEqual(['e1'])
  })

  it('keeps a row of the platform plane that belongs to the tenant', async () => {
    const r = rig({ items: [record(1, { plane: 'platform' })] })
    const page = await r.service.listEvents(QUERY, MEMBER)
    expect(page.items.map((item) => item.plane)).toEqual(['platform'])
  })

  it('gives the handle of an address as the HMAC of its stored form under its own domain', async () => {
    const r = rig({ items: [record(1, { ip: '198.51.100.1' })] })
    const page = await r.service.listEvents(QUERY, MEMBER)
    expect(page.items[0]?.ipHandle).toBe(hmacSha256('auth-event-ip:198.51.100.1', KEY))
  })

  it('leaves out an item that is not an object and counts it', async () => {
    const r = rig({ items: [null, 7, 'text', record(1)] })
    const page = await r.service.listEvents(QUERY, MEMBER)
    expect(page.items.map((item) => item.id)).toEqual(['e1'])
    expect(r.seen[1]).toMatchObject({ details: { returned: 1, dropped: 3 } })
  })

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['text', 'page'],
    ['a list', []]
  ])('answers 503 when the store answers %s instead of a page', async (_name, value) => {
    const r = rig()
    r.answer.value = value
    expect(await refusal(r.service.listEvents(QUERY, MEMBER))).toMatchObject({ status: 503 })
  })
})
