/**
 * @fileoverview The cursor of an event read is bound to its query, its tenant and the store's own cursor.
 *
 * @layer Test
 */

import { createHmac } from 'node:crypto'

import { hmacSha256 } from '@bymax-one/nest-auth'
import type { AuthEventsFilter } from '@bymax-one/nest-auth'

import { openCursor, sealCursor } from './auth-events-admin-cursor'
import { KEY, MEMBER, PLATFORM, QUERY, record, rig } from './auth-events-admin.rig.spec'

const FILTER = { from: QUERY.from, to: QUERY.to }
const WINDOW = [Date.parse(QUERY.from), Date.parse(QUERY.to)] as const
const T1 = { kind: 'tenant', tenantId: 't1' } as const
const T2 = { kind: 'tenant', tenantId: 't2' } as const

/** A cursor the caller got from a first page of the rig. */
async function firstPage(
  r: ReturnType<typeof rig>,
  input = QUERY,
  actor: object = MEMBER
): Promise<string> {
  r.answer.value = { items: [record(1)], nextCursor: 'store-1' }
  const page = await r.service.listEvents(input, actor as never)
  return page.nextCursor as string
}

/** The fields of a sealed cursor. */
function unwrap(sealed: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(sealed, 'base64url').toString('utf8')) as Record<string, unknown>
}

describe('the cursor of an event read', () => {
  it('seals the store cursor so the caller never holds it, and hands it back on the same query', async () => {
    const r = rig()
    const cursor = await firstPage(r)
    expect(cursor).not.toContain('store-1')
    await r.service.listEvents({ ...QUERY, cursor }, MEMBER)
    expect(r.calls.at(-1)?.cursor).toBe('store-1')
  })

  it('continues when only the page size changes', async () => {
    const r = rig()
    const cursor = await firstPage(r)
    await r.service.listEvents({ ...QUERY, cursor, limit: 7 }, MEMBER)
    expect(r.calls.at(-1)).toMatchObject({ cursor: 'store-1', limit: 7 })
  })

  it('continues when the instants are spelled differently but are the same', async () => {
    const r = rig()
    const cursor = await firstPage(r)
    await r.service.listEvents({ ...QUERY, from: '2026-12-19T00:00:00Z', cursor }, MEMBER)
    expect(r.calls.at(-1)?.cursor).toBe('store-1')
  })

  // Scenario: a cursor issued for another query.
  // Expected: the read restarts at the first page; the store receives no cursor.
  it.each([
    ['a moving to', { to: '2026-12-21T00:00:01.000Z' }],
    ['a moving from', { from: '2026-12-19T00:00:01.000Z' }],
    ['another type', { types: ['login'] as never }],
    ['another reason', { reasons: ['account_blocked'] }],
    ['another user', { userId: 'u9' }],
    ['another email', { email: 'x@example.com' }],
    ['another address', { ip: '198.51.100.9' }],
    ['another session', { sessionFamily: 'sf' }],
    ['another plane', { plane: 'platform' as const }]
  ])('restarts at the first page for %s', async (_name, change) => {
    const r = rig()
    const cursor = await firstPage(r)
    await r.service.listEvents({ ...QUERY, ...change, cursor }, MEMBER)
    expect(r.calls.at(-1)).not.toHaveProperty('cursor')
  })

  it('restarts at the first page when a cursor of tenant t1 is handed to a read of tenant t2', async () => {
    const r = rig()
    const cursor = await firstPage(r)
    await r.service.listEvents({ ...QUERY, tenantId: 't2', cursor }, PLATFORM)
    expect(r.calls.at(-1)).not.toHaveProperty('cursor')
  })

  it('restarts at the first page when a caller keeps its own seal and puts another tenant’s store cursor in', async () => {
    const r = rig()
    const own = await firstPage(r)
    const theirs = sealCursor(KEY, T2, FILTER, WINDOW, 'store-of-t2')
    const swapped = JSON.parse(Buffer.from(own, 'base64url').toString('utf8')) as Record<
      string,
      string
    >
    swapped.c = (JSON.parse(Buffer.from(theirs, 'base64url').toString('utf8')) as { c: string }).c
    const forged = Buffer.from(JSON.stringify(swapped)).toString('base64url')
    await r.service.listEvents({ ...QUERY, cursor: forged }, MEMBER)
    expect(r.calls.at(-1)).not.toHaveProperty('cursor')
  })

  it.each([
    ['text that is not a cursor', 'not-a-cursor'],
    ['an empty cursor', ''],
    ['JSON that is not an object', Buffer.from('7').toString('base64url')],
    [
      'an object with another version',
      Buffer.from(JSON.stringify({ v: 2, c: 'x', m: 'a'.repeat(64) })).toString('base64url')
    ],
    [
      'an object with no store cursor',
      Buffer.from(JSON.stringify({ v: 1, m: 'a'.repeat(64) })).toString('base64url')
    ],
    [
      'a seal that is not 64 hex digits',
      Buffer.from(JSON.stringify({ v: 1, c: 'x', m: 'zz' })).toString('base64url')
    ],
    [
      'a wrong seal',
      Buffer.from(JSON.stringify({ v: 1, c: 'x', m: 'a'.repeat(64) })).toString('base64url')
    ]
  ])('restarts at the first page for %s', async (_name, cursor) => {
    const r = rig()
    await r.service.listEvents({ ...QUERY, cursor }, MEMBER)
    expect(r.calls.at(-1)).not.toHaveProperty('cursor')
  })

  it('refuses a cursor over 8306 characters before the store is asked', async () => {
    const r = rig()
    await expect(
      r.service.listEvents({ ...QUERY, cursor: 'c'.repeat(8307) }, MEMBER)
    ).rejects.toMatchObject({ status: 400 })
    expect(r.calls).toHaveLength(0)
  })

  it('pages on from a store cursor of 1024 characters that JSON escapes to six bytes each', async () => {
    const r = rig()
    const store = '\u0001'.repeat(1024)
    r.answer.value = { items: [record(1)], nextCursor: store }
    const page = await r.service.listEvents(QUERY, MEMBER)
    expect(page.nextCursor).toHaveLength(8306)
    await r.service.listEvents({ ...QUERY, cursor: page.nextCursor as string }, MEMBER)
    expect(r.calls.at(-1)).toMatchObject({ cursor: store })
  })

  it('audits hasCursor for a cursor that was sent, even when it restarts', async () => {
    const r = rig()
    await r.service.listEvents({ ...QUERY, cursor: 'junk' }, MEMBER)
    expect(r.seen[0]?.details).toMatchObject({ hasCursor: true })
  })
})

describe('openCursor and sealCursor', () => {
  it('opens what it sealed for the same scope, filters and window', () => {
    const sealed = sealCursor(KEY, T1, FILTER, WINDOW, 'abc')
    expect(openCursor(KEY, T1, FILTER, WINDOW, sealed)).toBe('abc')
  })

  it('does not open under another key or another tenant', () => {
    const sealed = sealCursor(KEY, T1, FILTER, WINDOW, 'abc')
    expect(openCursor('z'.repeat(64), T1, FILTER, WINDOW, sealed)).toBeUndefined()
    expect(openCursor(KEY, T2, FILTER, WINDOW, sealed)).toBeUndefined()
  })

  it('keeps two field values that differ only in where one ends apart', () => {
    const a = sealCursor(KEY, T1, { ...FILTER, userId: 'a', sessionFamily: 'b:c' }, WINDOW, 'x')
    expect(
      openCursor(KEY, T1, { ...FILTER, userId: 'a:b', sessionFamily: 'c' }, WINDOW, a)
    ).toBeUndefined()
  })

  it('treats the order of types and reasons as no difference', () => {
    const a = sealCursor(
      KEY,
      T1,
      { ...FILTER, types: ['login', 'logout'], reasons: ['a', 'b'] },
      WINDOW,
      'x'
    )
    expect(
      openCursor(KEY, T1, { ...FILTER, types: ['logout', 'login'], reasons: ['b', 'a'] }, WINDOW, a)
    ).toBe('x')
  })

  it('tells an absent filter from an empty-text one', () => {
    const a = sealCursor(KEY, T1, FILTER, WINDOW, 'x')
    expect(openCursor(KEY, T1, { ...FILTER, userId: '' }, WINDOW, a)).toBeUndefined()
  })

  it('is the seal of the documented structure, with every absent filter as null', () => {
    const expected = hmacSha256(
      JSON.stringify({
        domain: 'auth-event-cursor',
        version: 1,
        scope: { kind: 'tenant', tenantId: 't1' },
        window: [WINDOW[0], WINDOW[1]],
        types: null,
        reasons: null,
        userId: null,
        email: null,
        ip: null,
        sessionFamily: null,
        plane: null,
        store: 'abc'
      }),
      KEY
    )
    expect(unwrap(sealCursor(KEY, T1, FILTER, WINDOW, 'abc'))).toEqual({
      v: 1,
      c: 'abc',
      m: expected
    })
  })

  it('is the seal of the documented structure, with every filter and the lists sorted', () => {
    const filter = {
      ...FILTER,
      types: ['logout', 'login'],
      reasons: ['b', 'a'],
      userId: 'u1',
      email: 'e@x.com',
      ip: '198.51.100.1',
      sessionFamily: 'sf',
      plane: 'dashboard'
    } as AuthEventsFilter
    const expected = hmacSha256(
      JSON.stringify({
        domain: 'auth-event-cursor',
        version: 1,
        scope: { kind: 'tenant', tenantId: 't1' },
        window: [WINDOW[0], WINDOW[1]],
        types: ['login', 'logout'],
        reasons: ['a', 'b'],
        userId: 'u1',
        email: 'e@x.com',
        ip: '198.51.100.1',
        sessionFamily: 'sf',
        plane: 'dashboard',
        store: 'abc'
      }),
      KEY
    )
    expect(unwrap(sealCursor(KEY, T1, filter, WINDOW, 'abc')).m).toBe(expected)
  })

  it.each([
    ['another version', { v: 2 }],
    ['a seal followed by more text', { m: 'SEAL-zz' }],
    ['a seal preceded by more text', { m: 'zz-SEAL' }]
  ])('does not open a cursor with a good seal and %s', (_name, change) => {
    const sealed = unwrap(sealCursor(KEY, T1, FILTER, WINDOW, 'abc'))
    const mutated = Object.fromEntries(
      Object.entries(change).map(([key, value]) => [
        key,
        typeof value === 'string' ? value.replace('SEAL', sealed.m as string) : value
      ])
    )
    const forged = Buffer.from(JSON.stringify({ ...sealed, ...mutated })).toString('base64url')
    expect(openCursor(KEY, T1, FILTER, WINDOW, forged)).toBeUndefined()
  })

  it.each([
    ['JSON null', 'null'],
    ['text that is not JSON', 'not json']
  ])('does not open %s', (_name, text) => {
    expect(
      openCursor(KEY, T1, FILTER, WINDOW, Buffer.from(text).toString('base64url'))
    ).toBeUndefined()
  })

  // The sealed form changes only together with VERSION: a cursor already handed out is sealed under the old form, and
  // a changed form would send its holder back to the first page with no sign of why.
  it.each([
    [
      'one tenant',
      { kind: 'tenant', tenantId: 't1' } as const,
      '{"kind":"tenant","tenantId":"t1"}'
    ],
    [
      'a list of tenants',
      { kind: 'tenants', tenantIds: ['t2', 't1'] } as const,
      '{"kind":"tenants","tenantIds":["t1","t2"]}'
    ],
    ['every tenant', { kind: 'all' } as const, '{"kind":"all"}']
  ])('seals the form it was issued under for %s', (_name, scope, scopeJson) => {
    const filter = {
      ...FILTER,
      types: ['logout', 'login'],
      reasons: ['x'],
      userId: 'u1',
      email: 'e@x',
      ip: 'h',
      sessionFamily: 'sf',
      plane: 'dashboard'
    } satisfies AuthEventsFilter
    const form =
      '{"domain":"auth-event-cursor","version":1,"scope":' +
      scopeJson +
      ',"window":[1000,2000],"types":["login","logout"],"reasons":["x"],"userId":"u1","email":"e@x",' +
      '"ip":"h","sessionFamily":"sf","plane":"dashboard","store":"s1"}'
    const sealed = sealCursor(KEY, scope, filter, [1000, 2000], 's1')
    expect(unwrap(sealed)).toEqual({
      v: 1,
      c: 's1',
      m: createHmac('sha256', KEY).update(form, 'utf8').digest('hex')
    })
  })
})
