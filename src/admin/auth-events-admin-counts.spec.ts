/**
 * @fileoverview The four counts of `AuthEventsAdminService`: what the store is asked, who may ask, what is audited first,
 * and what a store that fails or lies becomes.
 *
 * @layer Test
 */

import { AuthException } from '@bymax-one/nest-auth'

import {
  MEMBER,
  OTHER,
  PLATFORM,
  QUERY,
  SYSTEM,
  refusal,
  rig as baseRig
} from './auth-events-admin.rig.spec'

/** The rig with the recorded types the options resolve to when none is set: every type. */
const ALL_TYPES = ['login_failed', 'lockout', 'login', 'logout'] as never
function rig(over: Parameters<typeof baseRig>[0] = {}): ReturnType<typeof baseRig> {
  return baseRig({ ...over, events: { types: ALL_TYPES, ...over.events } })
}

const { tenantId: _tenant, ...WINDOW } = QUERY
const REASONS = [{ type: 'login_failed', reason: 'invalid_credentials', count: 4 }]
const IPS = [
  { ip: '198.51.100.1', count: 5, distinctUsers: 2 },
  { ip: '198.51.100.2', count: 3, distinctUsers: 1 }
]

describe('AuthEventsAdminService counts', () => {
  describe('countByReason', () => {
    it('asks the store for the tenant, the window and no types, and returns the rows', async () => {
      const r = rig()
      r.countAnswer.value = REASONS
      await expect(r.service.countByReason(QUERY, MEMBER)).resolves.toEqual({ items: REASONS })
      expect(r.counted).toEqual([{ from: QUERY.from, to: QUERY.to, tenantId: 't1' }])
    })

    it('passes the types the caller names, and the platform plane as the empty tenant', async () => {
      const r = rig()
      await r.service.countByReason({ ...QUERY, tenantId: '', types: ['lockout'] }, PLATFORM)
      expect(r.counted).toEqual([
        { from: QUERY.from, to: QUERY.to, tenantId: '', types: ['lockout'] }
      ])
    })

    it('hands the store a signal that the timeout aborts', async () => {
      const r = rig({ events: { timeoutMs: 20 } })
      r.countAnswer.value = (): Promise<unknown> => new Promise(() => undefined)
      expect((await refusal(r.service.countByReason(QUERY, MEMBER))).status).toBe(503)
      expect(r.signals[0]?.aborted).toBe(true)
    })
  })

  describe('countByReasonAcrossTenants', () => {
    it('names the tenants, or none for every tenant, and never a single tenant', async () => {
      const r = rig()
      await r.service.countByReasonAcrossTenants({ ...WINDOW, tenantIds: ['t1', 't2'] }, PLATFORM)
      await r.service.countByReasonAcrossTenants(WINDOW, PLATFORM)
      expect(r.counted).toEqual([
        { from: QUERY.from, to: QUERY.to, tenantIds: ['t1', 't2'] },
        { from: QUERY.from, to: QUERY.to }
      ])
    })
  })

  describe('countByIp', () => {
    it('asks one address more than topN, defaults the types and returns the first topN', async () => {
      const r = rig()
      r.countAnswer.value = IPS
      const result = await r.service.countByIp({ ...QUERY, topN: 1 }, MEMBER)
      expect(r.counted).toEqual([
        {
          from: QUERY.from,
          to: QUERY.to,
          tenantId: 't1',
          types: ['login_failed', 'lockout'],
          topN: 2
        }
      ])
      expect(result.items).toHaveLength(1)
      expect(result.isComplete).toBe(false)
    })

    it('says the list is complete when the store held no more than topN', async () => {
      const r = rig()
      r.countAnswer.value = IPS
      const result = await r.service.countByIp({ ...QUERY, topN: 2 }, MEMBER)
      expect(result.items).toHaveLength(2)
      expect(result.isComplete).toBe(true)
      expect(r.counted[0]?.topN).toBe(3)
    })

    it('asks for ten addresses when topN is absent', async () => {
      const r = rig()
      await r.service.countByIp(QUERY, MEMBER)
      expect(r.counted[0]?.topN).toBe(11)
    })

    it('never returns an address, whole or lower-cased', async () => {
      const r = rig()
      r.countAnswer.value = [{ ip: '2001:DB8::AB', count: 1, distinctUsers: 1 }, ...IPS]
      const text = JSON.stringify(await r.service.countByIp(QUERY, MEMBER))
      for (const address of ['2001:DB8::AB', '2001:db8::ab', '198.51.100.1', '198.51.100.2']) {
        expect(text.toLowerCase()).not.toContain(address.toLowerCase())
      }
    })

    it('answers an empty, complete list and does not ask the store when no default type is recorded', async () => {
      const r = rig({ events: { types: ['login'] } })
      await expect(r.service.countByIp(QUERY, MEMBER)).resolves.toEqual({
        items: [],
        isComplete: true
      })
      expect(r.counted).toEqual([])
      expect(r.seen.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
    })

    it('narrows the default to the recorded types', async () => {
      const r = rig({ events: { types: ['lockout', 'login'] } })
      await r.service.countByIp(QUERY, MEMBER)
      expect(r.counted[0]?.types).toEqual(['lockout'])
    })
  })

  describe('countByIpAcrossTenants', () => {
    it('names the tenants and asks one more than topN', async () => {
      const r = rig()
      await r.service.countByIpAcrossTenants({ ...WINDOW, tenantIds: ['t2'], topN: 5 }, PLATFORM)
      expect(r.counted).toEqual([
        {
          from: QUERY.from,
          to: QUERY.to,
          tenantIds: ['t2'],
          types: ['login_failed', 'lockout'],
          topN: 6
        }
      ])
    })
  })

  describe('bounds', () => {
    type Service = ReturnType<typeof rig>['service']
    const bad: [string, (service: Service) => Promise<unknown>][] = [
      ['an empty window', (s) => s.countByReason({ ...QUERY, to: QUERY.from }, MEMBER)],
      ['topN 0', (s) => s.countByIp({ ...QUERY, topN: 0 }, MEMBER)],
      ['topN 51', (s) => s.countByIp({ ...QUERY, topN: 51 }, MEMBER)],
      ['an unknown type', (s) => s.countByReason({ ...QUERY, types: ['x' as never] }, MEMBER)],
      ['an unknown key', (s) => s.countByReason({ ...QUERY, limit: 5 } as never, MEMBER)],
      ['no tenant', (s) => s.countByReason({ ...WINDOW } as never, MEMBER)],
      ['a null tenant', (s) => s.countByIp({ ...QUERY, tenantId: null } as never, PLATFORM)],
      [
        'a tenant that is not text',
        (s) => s.countByReason({ ...QUERY, tenantId: 7 } as never, PLATFORM)
      ]
    ]

    it.each(bad)(
      'refuses %s with 400 and asks neither the store nor the audit hook',
      async (_name, call) => {
        const r = rig()
        expect(await refusal(call(r.service))).toMatchObject({
          status: 400,
          code: 'auth.validation'
        })
        expect(r.counted).toEqual([])
        expect(r.seen).toEqual([])
      }
    )
  })

  describe('who may count', () => {
    it('refuses a dashboard actor on another tenant and the system caller, before the store', async () => {
      const r = rig()
      for (const actor of [OTHER, SYSTEM]) {
        for (const call of [
          r.service.countByReason(QUERY, actor),
          r.service.countByIp(QUERY, actor)
        ]) {
          expect(await refusal(call)).toMatchObject({ status: 403, code: 'auth.forbidden' })
        }
      }
      expect(r.counted).toEqual([])
      expect(r.seen).toEqual([])
    })

    it('refuses a dashboard actor and the system caller on every count across tenants', async () => {
      const r = rig()
      for (const actor of [MEMBER, SYSTEM]) {
        expect((await refusal(r.service.countByReasonAcrossTenants(WINDOW, actor))).status).toBe(
          403
        )
        expect((await refusal(r.service.countByIpAcrossTenants(WINDOW, actor))).status).toBe(403)
      }
      expect(r.counted).toEqual([])
    })

    it.each([
      ['a dashboard actor', MEMBER],
      ['the system caller', SYSTEM]
    ])(
      'refuses %s on the platform plane before the store and the audit hook',
      async (_n, actor) => {
        for (const call of [
          (r: ReturnType<typeof rig>) => r.service.countByReason({ ...QUERY, tenantId: '' }, actor),
          (r: ReturnType<typeof rig>) => r.service.countByIp({ ...QUERY, tenantId: '' }, actor)
        ]) {
          const r = rig()
          expect(await refusal(call(r))).toMatchObject({ status: 403, code: 'auth.forbidden' })
          expect(r.counted).toEqual([])
          expect(r.seen).toEqual([])
        }
      }
    )

    it('lets a platform actor count the platform plane by address, and audits it as the plane', async () => {
      const r = rig()
      await r.service.countByIp({ ...QUERY, tenantId: '', topN: 2 }, PLATFORM)
      expect(r.counted).toEqual([
        {
          from: QUERY.from,
          to: QUERY.to,
          tenantId: '',
          types: ['login_failed', 'lockout'],
          topN: 3
        }
      ])
      expect(r.seen[0]).toMatchObject({
        action: 'auth.events.read',
        target: { type: 'auth_events', tenantId: '' },
        details: { scope: 'tenant', tenantCount: 1 }
      })
    })

    // Scenario: the dashboard actor's own tenant is planted on Object.prototype, so a scope that names no tenant of its own
    // reads it through the prototype and would let that actor in.
    // Expected: each platform-only count still answers 403, the store is not asked and no audit event is written.
    it('refuses a dashboard actor on every platform-only count with its tenant planted on Object.prototype', async () => {
      const r = rig()
      const calls: [string, () => Promise<unknown>][] = [
        [
          'countByReason with the empty tenant',
          () => r.service.countByReason({ ...QUERY, tenantId: '' }, MEMBER)
        ],
        [
          'countByIp with the empty tenant',
          () => r.service.countByIp({ ...QUERY, tenantId: '' }, MEMBER)
        ],
        ['countByReasonAcrossTenants', () => r.service.countByReasonAcrossTenants(WINDOW, MEMBER)],
        ['countByIpAcrossTenants', () => r.service.countByIpAcrossTenants(WINDOW, MEMBER)]
      ]
      Object.assign(Object.prototype, { tenantId: MEMBER.tenantId })
      try {
        for (const [name, call] of calls) {
          expect([name, (await refusal(call())).status]).toEqual([name, 403])
        }
      } finally {
        Reflect.deleteProperty(Object.prototype, 'tenantId')
      }
      expect(r.counted).toEqual([])
      expect(r.seen).toEqual([])
    })

    it('lets a platform actor count any tenant', async () => {
      const r = rig()
      await r.service.countByReason({ ...QUERY, tenantId: 'other' }, PLATFORM)
      expect(r.counted[0]?.tenantId).toBe('other')
    })
  })

  describe('countByIp signal', () => {
    it('hands the store a signal that the timeout aborts', async () => {
      const r = rig({ events: { timeoutMs: 20 } })
      r.countAnswer.value = (): Promise<unknown> => new Promise(() => undefined)
      expect((await refusal(r.service.countByIp(QUERY, MEMBER))).status).toBe(503)
      expect(r.signals[0]?.aborted).toBe(true)
    })
  })

  describe('audit', () => {
    it('records requested before the store is asked and succeeded after, with the size and no filter value', async () => {
      const order: string[] = []
      const r = rig({
        hook: (event) => {
          order.push(`audit:${event.outcome}`)
          r.seen.push(event)
        }
      })
      r.countAnswer.value = async () => {
        order.push('store')
        return IPS
      }
      await r.service.countByIp({ ...QUERY, topN: 5, types: ['lockout'] }, MEMBER)
      expect(order).toEqual(['audit:requested', 'store', 'audit:succeeded'])
      expect(r.seen.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
      const [requested, closed] = r.seen
      expect(requested).toMatchObject({
        action: 'auth.events.read',
        target: { type: 'auth_events', tenantId: 't1' },
        details: { scope: 'tenant', tenantCount: 1, from: QUERY.from, to: QUERY.to, topN: 5 }
      })
      expect(closed?.details).toMatchObject({ returned: 2 })
      expect(JSON.stringify(r.seen)).not.toContain('lockout')
      expect(JSON.stringify(r.seen)).not.toContain('198.51.100')
    })

    it('names the scope of a count across tenants as every tenant or the tenants named, and the size only for addresses', async () => {
      const r = rig()
      await r.service.countByReasonAcrossTenants(WINDOW, PLATFORM)
      await r.service.countByReasonAcrossTenants({ ...WINDOW, tenantIds: ['a', 'b'] }, PLATFORM)
      const opened = r.seen.filter((e) => e.outcome === 'requested')
      expect(opened.map((e) => e.details)).toEqual([
        { scope: 'all', tenantCount: 0, from: QUERY.from, to: QUERY.to },
        { scope: 'tenants', tenantCount: 2, from: QUERY.from, to: QUERY.to }
      ])
      expect(opened.every((e) => !('topN' in (e.details ?? {})))).toBe(true)
    })

    it('names no tenant of a count across tenants', async () => {
      const r = rig()
      await r.service.countByReasonAcrossTenants(
        { ...WINDOW, tenantIds: ['secret-tenant'] },
        PLATFORM
      )
      expect(JSON.stringify(r.seen)).not.toContain('secret-tenant')
      expect(r.seen[0]).toMatchObject({
        target: { type: 'auth_events' },
        details: { scope: 'tenants', tenantCount: 1 }
      })
    })

    it('refuses with 503 audit_unavailable when no hook is bound, and does not ask the store', async () => {
      const r = rig({ hook: null })
      expect(await refusal(r.service.countByReason(QUERY, MEMBER))).toMatchObject({
        status: 503,
        code: 'auth.audit_unavailable'
      })
      expect(r.counted).toEqual([])
    })

    it('refuses with 503 audit_failed when the hook throws, and does not ask the store', async () => {
      const r = rig({
        hook: () => {
          throw new Error('down')
        }
      })
      expect(await refusal(r.service.countByIp(QUERY, MEMBER))).toMatchObject({
        status: 503,
        code: 'auth.audit_failed'
      })
      expect(r.counted).toEqual([])
    })

    it('closes failed when the store throws', async () => {
      const r = rig()
      r.countAnswer.value = (): Promise<unknown> => Promise.reject(new Error('boom'))
      await refusal(r.service.countByReason(QUERY, MEMBER))
      expect(r.seen.map((e) => e.outcome)).toEqual(['requested', 'failed'])
    })
  })

  describe('a store that fails', () => {
    it('answers 503 and keeps the cause when it throws', async () => {
      const r = rig()
      const cause = new Error('boom')
      r.countAnswer.value = (): Promise<unknown> => Promise.reject(cause)
      const refused = await refusal(r.service.countByIp(QUERY, MEMBER))
      expect(refused).toMatchObject({ status: 503, code: 'auth.service_unavailable' })
      expect((refused.error as AuthException).cause).toBe(cause)
    })

    it('answers 503 and closes the audit as failed when a row of the answer throws on reading', async () => {
      const r = rig()
      const row = { type: 'login_failed', reason: null, ip: '198.51.100.7', distinctUsers: 1 }
      r.countAnswer.value = [
        Object.defineProperty(row, 'count', {
          get: (): number => {
            throw new Error('boom')
          },
          enumerable: true
        })
      ]
      expect((await refusal(r.service.countByReason(QUERY, MEMBER))).code).toBe(
        'auth.service_unavailable'
      )
      expect((await refusal(r.service.countByIp(QUERY, MEMBER))).code).toBe(
        'auth.service_unavailable'
      )
      expect(r.seen.map((e) => e.outcome)).toEqual(['requested', 'failed', 'requested', 'failed'])
    })

    it('answers 503 when it does not answer within timeoutMs', async () => {
      const r = rig({ events: { timeoutMs: 20 } })
      r.countAnswer.value = (): Promise<unknown> => new Promise(() => undefined)
      expect((await refusal(r.service.countByReason(QUERY, MEMBER))).status).toBe(503)
    })

    it.each([null, {}, [{ type: 'login_failed' }], 'x'])(
      'answers 503 for the answer %p',
      async (answer) => {
        const r = rig()
        r.countAnswer.value = answer
        expect((await refusal(r.service.countByReason(QUERY, MEMBER))).status).toBe(503)
        expect((await refusal(r.service.countByIp(QUERY, MEMBER))).status).toBe(503)
      }
    )
  })

  it('answers feature_not_configured when no store is bound, after the bounds and the actor', async () => {
    const r = rig({ store: false })
    expect((await refusal(r.service.countByReason(QUERY, MEMBER))).code).toBe(
      'auth.feature_not_configured'
    )
    expect(
      (await refusal(r.service.countByReason({ ...QUERY, to: QUERY.from }, MEMBER))).code
    ).toBe('auth.validation')
    expect((await refusal(r.service.countByReason(QUERY, OTHER))).code).toBe('auth.forbidden')
  })
})
