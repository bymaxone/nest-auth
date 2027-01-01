/**
 * @fileoverview `AuthEventsAdminService.listEvents`: who may read, what is asked of the store, what comes back.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import {
  MEMBER,
  OTHER,
  PLATFORM,
  QUERY,
  SYSTEM,
  record,
  refusal,
  rig
} from './auth-events-admin.rig.spec'

describe('AuthEventsAdminService.listEvents', () => {
  let warn: jest.SpyInstance

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('asks the store for the tenant, the window and the default page size, with a signal', async () => {
    const r = rig({ items: [record(1)] })
    await r.service.listEvents(QUERY, MEMBER)
    expect(r.calls).toEqual([{ from: QUERY.from, to: QUERY.to, tenantId: 't1', limit: 50 }])
    expect(r.signals[0]).toBeInstanceOf(AbortSignal)
  })

  it('hands the store the window in toISOString form, whatever spelling the caller used', async () => {
    const r = rig()
    await r.service.listEvents(
      { ...QUERY, from: '2026-12-19T00:00:00Z', to: '2026-12-21T00:00:00.5Z' },
      MEMBER
    )
    expect(r.calls[0]).toMatchObject({
      from: '2026-12-19T00:00:00.000Z',
      to: '2026-12-21T00:00:00.500Z'
    })
  })

  it('returns each row as a view with the network of the address and a 64-digit handle, never the address', async () => {
    const r = rig({ items: [record(1), record(2)] })
    const page = await r.service.listEvents(QUERY, MEMBER)
    expect(page.items.map((item) => item.ipMasked)).toEqual(['198.51.100.x', '198.51.100.x'])
    expect(page.items[0]?.ipHandle).toMatch(/^[0-9a-f]{64}$/)
    expect(page.items[0]?.ipHandle).not.toBe(page.items[1]?.ipHandle)
    expect(Object.keys(page.items[0] ?? {}).sort()).toEqual(
      [
        'at',
        'email',
        'id',
        'ipHandle',
        'ipMasked',
        'plane',
        'reason',
        'sessionFamily',
        'type',
        'userAgent',
        'userId',
        'via'
      ].sort()
    )
    expect(page.nextCursor).toBeNull()
    expect(JSON.stringify(page)).not.toContain('198.51.100.1')
    expect(JSON.stringify(page)).not.toContain('198.51.100.2')
  })

  it('gives two rows of one address one handle, and keeps a stored masked address as it is', async () => {
    const r = rig({
      items: [
        record(1, { ip: '198.51.100.7' }),
        record(2, { ip: '198.51.100.7' }),
        record(3, { ip: '203.0.113.x' })
      ]
    })
    const page = await r.service.listEvents(QUERY, MEMBER)
    expect(page.items[0]?.ipHandle).toBe(page.items[1]?.ipHandle)
    expect(page.items[2]?.ipMasked).toBe('203.0.113.x')
  })

  it('reads the platform administrator of any tenant', async () => {
    const r = rig({ items: [record(1, { tenantId: 't2' })] })
    const page = await r.service.listEvents({ ...QUERY, tenantId: 't2' }, PLATFORM)
    expect(page.items).toHaveLength(1)
  })

  // Scenario: a caller the method does not accept.
  // Expected: the refusal, with the store never asked and nothing audited.
  it.each([
    ['a dashboard actor of another tenant', OTHER, 403],
    ['the system caller', SYSTEM, 403],
    ['an actor that is not an object', 'root', 400],
    ['an actor with no plane', { userId: 'x', role: 'r' }, 400]
  ])('refuses %s before the store or the audit hook', async (_name, actor, status) => {
    const r = rig({ items: [record(1)] })
    const refused = await refusal(r.service.listEvents(QUERY, actor as never))
    expect(refused.status).toBe(status)
    expect(r.calls).toHaveLength(0)
    expect(r.seen).toHaveLength(0)
  })

  it('refuses a missing or malformed tenant before the store or the audit hook', async () => {
    const r = rig()
    for (const tenantId of [undefined, 7, '', 'x'.repeat(129)]) {
      const refused = await refusal(r.service.listEvents({ ...QUERY, tenantId } as never, PLATFORM))
      expect(refused.status).toBe(400)
    }
    expect(r.calls).toHaveLength(0)
    expect(r.seen).toHaveLength(0)
  })

  it('answers 501 before the audit hook when events are off, and when no repository is bound', async () => {
    for (const r of [rig({ events: { enabled: false } }), rig({ store: false })]) {
      const refused = await refusal(r.service.listEvents(QUERY, MEMBER))
      expect(refused).toMatchObject({ status: 501, code: 'auth.feature_not_configured' })
      expect(r.calls).toHaveLength(0)
      expect(r.seen).toHaveLength(0)
    }
  })

  it('answers 503 auth.audit_unavailable with no hook, and never asks the store', async () => {
    const r = rig({ hook: null, items: [record(1)] })
    expect(await refusal(r.service.listEvents(QUERY, MEMBER))).toMatchObject({
      status: 503,
      code: 'auth.audit_unavailable'
    })
    expect(r.calls).toHaveLength(0)
  })

  it('answers 503 auth.audit_failed when the hook throws, and never asks the store', async () => {
    const r = rig({
      hook: () => {
        throw new Error('trail down')
      }
    })
    expect(await refusal(r.service.listEvents(QUERY, MEMBER))).toMatchObject({
      status: 503,
      code: 'auth.audit_failed'
    })
    expect(r.calls).toHaveLength(0)
  })

  it('audits requested before the store is asked, then succeeded', async () => {
    const order: string[] = []
    const r = rig({
      items: [record(1), record(2, { tenantId: 't2' })],
      hook: (event) => {
        order.push(`audit:${event.outcome}`)
      }
    })
    r.answer.value = async () => {
      order.push('store')
      return { items: [record(1), record(2, { tenantId: 't2' })], nextCursor: null }
    }
    await r.service.listEvents(
      { ...QUERY, email: 'USER1@example.com', ip: '198.51.100.1', limit: 10 },
      MEMBER
    )
    expect(order).toEqual(['audit:requested', 'store', 'audit:succeeded'])
  })

  it('records the action, the actor, the tenant and an allow-list of details', async () => {
    const r = rig({ items: [record(1), record(2, { tenantId: 't2' })] })
    await r.service.listEvents(
      { ...QUERY, email: 'user1@example.com', ip: '198.51.100.1', limit: 10 },
      MEMBER
    )
    const [requested, succeeded] = r.seen
    expect(requested).toMatchObject({
      action: 'auth.events.read',
      outcome: 'requested',
      actor: { id: 'u-admin', plane: 'dashboard', tenantId: 't1' },
      target: { type: 'auth_events', tenantId: 't1' },
      details: {
        scope: 'tenant',
        tenantCount: 1,
        from: QUERY.from,
        to: QUERY.to,
        pageSize: 10,
        hasCursor: false
      }
    })
    expect(Object.keys(requested?.details ?? {}).sort()).toEqual(
      ['from', 'hasCursor', 'pageSize', 'scope', 'tenantCount', 'to'].sort()
    )
    expect(succeeded).toMatchObject({ outcome: 'succeeded', details: { returned: 1, dropped: 1 } })
  })

  it('audits failed and answers 503 when the store throws, keeping the store error on the cause only', async () => {
    const r = rig()
    r.answer.value = async () => {
      throw new Error('connect ECONNREFUSED 10.0.0.9 for user1@example.com')
    }
    const refused = await refusal(r.service.listEvents(QUERY, MEMBER))
    expect(refused).toMatchObject({ status: 503, code: 'auth.service_unavailable' })
    expect(JSON.stringify(refused.error.getResponse())).not.toContain('10.0.0.9')
    expect((refused.error.cause as Error).message).toContain('ECONNREFUSED')
    expect(r.seen.map((event) => event.outcome)).toEqual(['requested', 'failed'])
  })

  it('answers 503 with the original as cause when a row throws as it is read, and audits failed', async () => {
    const boom = new Error('getter exploded')
    const row = Object.defineProperty({ ...record(1) }, 'id', {
      get: () => {
        throw boom
      },
      enumerable: true
    })
    const r = rig({ items: [row] })
    const refused = await refusal(r.service.listEvents(QUERY, MEMBER))
    expect(refused).toMatchObject({ status: 503, code: 'auth.service_unavailable' })
    expect(refused.error.cause).toBe(boom)
    expect(r.seen.map((event) => event.outcome)).toEqual(['requested', 'failed'])
  })

  it('answers 503 with the original as cause when the page getter throws', async () => {
    const boom = new Error('page exploded')
    const r = rig()
    r.answer.value = async () =>
      Object.defineProperty({}, 'items', {
        get: () => {
          throw boom
        }
      })
    const refused = await refusal(r.service.listEvents(QUERY, MEMBER))
    expect(refused).toMatchObject({ status: 503, code: 'auth.service_unavailable' })
    expect(refused.error.cause).toBe(boom)
  })

  it('answers 503 when the store does not answer within timeoutMs, and audits failed', async () => {
    jest.useFakeTimers()
    try {
      const r = rig({ events: { timeoutMs: 100 } })
      r.answer.value = () => new Promise<never>(() => undefined)
      const pending = refusal(r.service.listEvents(QUERY, MEMBER))
      await jest.advanceTimersByTimeAsync(101)
      expect(await pending).toMatchObject({ status: 503, code: 'auth.service_unavailable' })
      expect(r.seen.map((event) => event.outcome)).toEqual(['requested', 'failed'])
    } finally {
      jest.useRealTimers()
    }
  })

  it.each([
    ['no page', null],
    ['items that are not a list', { items: 'x', nextCursor: null }],
    ['a cursor that is not text', { items: [], nextCursor: 7 }],
    ['a cursor that is empty', { items: [], nextCursor: '' }],
    ['a cursor over 1024 characters', { items: [], nextCursor: 'c'.repeat(1025) }]
  ])('answers 503 when the store answers %s', async (_name, value) => {
    const r = rig()
    r.answer.value = value
    const refused = await refusal(r.service.listEvents(QUERY, MEMBER))
    expect(refused).toMatchObject({ status: 503, code: 'auth.service_unavailable' })
    expect(refused.error.cause).toBeUndefined()
    expect(r.seen.map((event) => event.outcome)).toEqual(['requested', 'failed'])
  })

  // Scenario: the store returns rows that are not what was asked.
  // Expected: they are left out and counted in the audit record; the log line is a constant and carries no value.
  it('leaves out rows of another tenant, of the platform plane, outside the window or of another type', async () => {
    const r = rig({
      items: [
        record(1),
        record(2, { tenantId: 't2' }),
        record(3, { tenantId: '', plane: 'platform' }),
        record(4, { at: '2026-12-22T00:00:00.000Z' }),
        record(5, { at: '2026-12-21T00:00:00.000Z' }),
        record(6, { type: 'login', reason: null })
      ]
    })
    const page = await r.service.listEvents({ ...QUERY, types: ['login_failed'] }, MEMBER)
    expect(page.items.map((item) => item.id)).toEqual(['e1'])
    expect(warn).toHaveBeenCalledWith('AUTH_EVENTS_STORE_OUT_OF_SCOPE')
    expect(r.seen[1]).toMatchObject({ details: { returned: 1, dropped: 5 } })
  })

  it('logs under the BymaxAuthAdmin context and only when a row was left out', async () => {
    const contexts: unknown[] = []
    warn.mockImplementation(function (this: { context?: string }) {
      contexts.push(this.context)
    })
    await rig({ items: [record(1)] }).service.listEvents(QUERY, MEMBER)
    expect(warn).not.toHaveBeenCalled()
    await rig({ items: [record(1), record(2, { tenantId: 't2' })] }).service.listEvents(
      QUERY,
      MEMBER
    )
    expect(contexts).toEqual(['BymaxAuthAdmin'])
  })

  it('leaves out rows that break the email, address, user, reason, session and plane filters it sent', async () => {
    const r = rig({
      items: [
        record(1, { sessionFamily: 'sf' }),
        record(2, { email: 'other@example.com', sessionFamily: 'sf' }),
        record(3, { ip: '198.51.100.99', sessionFamily: 'sf' }),
        record(4, { userId: 'u9', sessionFamily: 'sf' }),
        record(5, { reason: 'account_blocked', sessionFamily: 'sf' }),
        record(6, { sessionFamily: 'other' }),
        record(7, { plane: 'platform', sessionFamily: 'sf' }),
        record(8, { email: null, sessionFamily: 'sf' })
      ]
    })
    const page = await r.service.listEvents(
      {
        ...QUERY,
        email: ' User1@Example.com ',
        ip: '198.51.100.1',
        userId: 'u1',
        reasons: ['invalid_credentials'],
        sessionFamily: 'sf',
        plane: 'dashboard'
      },
      MEMBER
    )
    expect(page.items.map((item) => item.id)).toEqual(['e1'])
  })

  it('leaves out malformed rows and rows beyond the limit, and counts both', async () => {
    const r = rig({
      items: [
        record(1),
        null,
        'row',
        { ...record(2), ip: 7 },
        { ...record(3), type: 'nope' },
        record(4),
        record(5)
      ]
    })
    const page = await r.service.listEvents({ ...QUERY, limit: 2 }, MEMBER)
    expect(page.items.map((item) => item.id)).toEqual(['e1', 'e4'])
    expect(r.seen[1]).toMatchObject({ details: { returned: 2, dropped: 5 } })
  })

  it('compares instants as parsed times, not as strings', async () => {
    const r = rig({
      items: [
        record(1, { at: '2026-12-20T10:00:00Z' }),
        record(2, { at: '2026-12-20T12:00:00+02:00' }),
        record(3, { at: '2026-12-21T01:00:00+02:00' })
      ]
    })
    const page = await r.service.listEvents(QUERY, MEMBER)
    expect(page.items.map((item) => item.id)).toEqual(['e1', 'e2', 'e3'])
  })

  it('normalizes the email filter before the store and matches rows case-insensitively', async () => {
    const r = rig({ items: [record(1, { email: 'USER1@example.com' })] })
    const page = await r.service.listEvents({ ...QUERY, email: '  USER1@Example.COM ' }, MEMBER)
    expect(r.calls[0]?.email).toBe('user1@example.com')
    expect(page.items).toHaveLength(1)
  })

  it('answers no row for an email filter when the host stores no email', async () => {
    const r = rig({ events: { storeEmail: 'none' }, items: [record(1, { email: null })] })
    const page = await r.service.listEvents({ ...QUERY, email: 'user1@example.com' }, MEMBER)
    expect(page.items).toEqual([])
  })

  it('reduces an address filter to its network before the store when the host stores masked addresses', async () => {
    const r = rig({ events: { storeIp: 'masked' }, items: [record(1, { ip: '198.51.100.x' })] })
    const page = await r.service.listEvents({ ...QUERY, ip: '198.51.100.77' }, MEMBER)
    expect(r.calls[0]?.ip).toBe('198.51.100.x')
    expect(JSON.stringify(r.calls)).not.toContain('198.51.100.77')
    expect(page.items).toHaveLength(1)
  })

  it('passes the address as given when the host stores full addresses', async () => {
    const r = rig()
    await r.service.listEvents({ ...QUERY, ip: '2001:db8::1' }, MEMBER)
    expect(r.calls[0]?.ip).toBe('2001:db8::1')
  })

  it('groups by network under masked storage: two hosts of one network share a handle', async () => {
    const r = rig({
      events: { storeIp: 'masked' },
      items: [
        record(1, { ip: '198.51.100.x' }),
        record(2, { ip: '198.51.100.x' }),
        record(3, { ip: 'unknown' })
      ]
    })
    const page = await r.service.listEvents(QUERY, MEMBER)
    expect(page.items[0]?.ipHandle).toBe(page.items[1]?.ipHandle)
    expect(page.items[2]).toMatchObject({ ipMasked: 'unknown' })
    expect(page.items[2]?.ipHandle).not.toBe(page.items[0]?.ipHandle)
  })
})
