/**
 * @fileoverview The audited purge of the authentication event log: who may purge, what a purge takes, what the store is
 * asked, what the audit trail records on each way a purge ends, and a store that answers wrongly.
 *
 * @layer Test
 */

import type { AdminAuditEvent, IAuthHooks } from '@bymax-one/nest-auth'

import { brokenAuthEventAdapter } from '../testing/__tests__/broken-auth-event-store'
import { AdminAuditRunner } from './admin-audit-runner'
import { MAX_PURGE_LIMIT } from './auth-events-admin-purge'
import { AuthEventsAdminService } from './auth-events-admin.service'
import {
  KEY,
  MEMBER,
  OTHER,
  PLATFORM,
  SYSTEM,
  gatedHook,
  record,
  refusal,
  stillPending
} from './auth-events-admin.rig.spec'

const NOW = Date.parse('2026-12-31T12:00:00.000Z')
const BEFORE = '2026-12-01T00:00:00.000Z'
const INPUT = { tenantId: 't1', before: BEFORE, limit: 100 }
const ACROSS = { before: BEFORE, limit: 100 }

interface PurgeParams {
  tenantId?: string
  before: Date
  limit: number
}

/** The service over a store whose `purge` answers `answer`, and a hook that records the audit events. */
function harness(
  over: {
    answer?: unknown | (() => Promise<unknown>)
    hook?: IAuthHooks | null
    timeoutMs?: number
    store?: boolean
  } = {}
) {
  const purged: PurgeParams[] = []
  const seen: AdminAuditEvent[] = []
  const order: string[] = []
  const answer = 'answer' in over ? over.answer : 3
  const store = {
    purge: async (params: PurgeParams) => {
      order.push('store')
      purged.push(params)
      return typeof answer === 'function' ? await (answer as () => Promise<unknown>)() : answer
    },
    list: async () => ({ items: [], nextCursor: null })
  }
  const events = { enabled: true, timeoutMs: over.timeoutMs ?? 5000 } as never
  const hooks: IAuthHooks =
    over.hook === null
      ? {}
      : (over.hook ?? {
          onAdminAction: (e) => {
            order.push(`audit:${e.outcome}`)
            seen.push(e)
          }
        })
  const service = new AuthEventsAdminService(
    { events, hmacKey: KEY },
    over.store === false ? undefined : (store as never),
    new AdminAuditRunner(hooks)
  )
  return { service, purged, seen, order }
}

describe('AuthEventsAdminService purge', () => {
  beforeEach(() => jest.spyOn(Date, 'now').mockReturnValue(NOW))
  afterEach(() => jest.restoreAllMocks())

  describe('what the store is asked and what is recorded', () => {
    it('asks for one tenant, exactly, and records the pair around it', async () => {
      const h = harness({ answer: 3 })
      await expect(h.service.purgeEvents(INPUT, PLATFORM)).resolves.toEqual({
        deleted: 3,
        isComplete: true
      })
      expect(h.purged).toEqual([{ tenantId: 't1', before: new Date(BEFORE), limit: 100 }])
      expect(h.order).toEqual(['audit:requested', 'store', 'audit:succeeded'])
      expect(h.seen.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
      expect(h.seen[0]).toMatchObject({
        action: 'auth.events.purged',
        target: { type: 'auth_events', tenantId: 't1' },
        details: { scope: 'tenant', before: BEFORE, limit: 100 }
      })
      expect(h.seen[1]?.details).toMatchObject({ deleted: 3 })
    })

    it('reads the empty tenant as the platform plane and forwards it', async () => {
      const h = harness()
      await h.service.purgeEvents({ ...INPUT, tenantId: '' }, PLATFORM)
      expect(h.purged[0]).toEqual({ tenantId: '', before: new Date(BEFORE), limit: 100 })
      expect(h.seen[0]?.target).toEqual({ type: 'auth_events', tenantId: '' })
    })

    it('sends no tenant at all across tenants', async () => {
      const h = harness()
      await h.service.purgeEventsAcrossTenants(ACROSS, PLATFORM)
      expect(h.purged).toHaveLength(1)
      expect(Object.keys(h.purged[0] as object).sort()).toEqual(['before', 'limit'])
      expect(h.seen[0]?.target).toEqual({ type: 'auth_events' })
      expect(h.seen[0]?.details).toMatchObject({ scope: 'all' })
    })

    it('says the scope is not exhausted when the limit was reached, and exhausted below it', async () => {
      expect((await harness({ answer: 100 }).service.purgeEvents(INPUT, PLATFORM)).isComplete).toBe(
        false
      )
      expect((await harness({ answer: 99 }).service.purgeEvents(INPUT, PLATFORM)).isComplete).toBe(
        true
      )
      expect(await harness({ answer: 0 }).service.purgeEvents(INPUT, PLATFORM)).toEqual({
        deleted: 0,
        isComplete: true
      })
    })

    it('takes a boundary equal to now and the two ends of the limit', async () => {
      const h = harness({ answer: 0 })
      const at = new Date(NOW).toISOString()
      await h.service.purgeEvents({ ...INPUT, before: at, limit: 1 }, PLATFORM)
      await h.service.purgeEvents({ ...INPUT, limit: MAX_PURGE_LIMIT }, PLATFORM)
      expect(h.purged.map((p) => p.limit)).toEqual([1, 10_000])
    })
  })

  describe('the closing event', () => {
    it.each([
      ['succeeded', 3],
      ['failed', () => Promise.reject(new Error('boom'))]
    ])(
      'holds the answer of a purge that %s until the event is recorded',
      async (_outcome, answer) => {
        const gate = gatedHook()
        const h = harness({ answer, hook: gate.hook })
        const call = h.service.purgeEvents(INPUT, PLATFORM)
        const settled = call.then(
          () => 'answered',
          () => 'refused'
        )
        expect(await stillPending(settled)).toBe(true)
        expect(gate.held()).toBe(1)
        gate.release()
        expect(await settled).toBe(answer === 3 ? 'answered' : 'refused')
      }
    )
  })

  describe('who may purge', () => {
    const calls = [
      ['purgeEvents', (h: ReturnType<typeof harness>, a: never) => h.service.purgeEvents(INPUT, a)],
      [
        'purgeEvents on the platform plane',
        (h: ReturnType<typeof harness>, a: never) =>
          h.service.purgeEvents({ ...INPUT, tenantId: '' }, a)
      ],
      [
        'purgeEventsAcrossTenants',
        (h: ReturnType<typeof harness>, a: never) => h.service.purgeEventsAcrossTenants(ACROSS, a)
      ]
    ] as const

    it.each(calls)(
      'refuses a dashboard actor of any tenant and the system caller on %s',
      async (_n, call) => {
        for (const actor of [MEMBER, OTHER, SYSTEM]) {
          const h = harness()
          expect(await refusal(call(h, actor as never))).toMatchObject({
            status: 403,
            code: 'auth.forbidden'
          })
          expect(h.purged).toEqual([])
          expect(h.seen).toEqual([])
        }
      }
    )

    it.each(calls)(
      'refuses a dashboard actor on %s with its tenant planted on Object.prototype',
      async (_n, call) => {
        const h = harness()
        Object.assign(Object.prototype, { tenantId: MEMBER.tenantId })
        try {
          expect((await refusal(call(h, MEMBER as never))).status).toBe(403)
        } finally {
          Reflect.deleteProperty(Object.prototype, 'tenantId')
        }
        expect(h.purged).toEqual([])
        expect(h.seen).toEqual([])
      }
    )
  })

  describe('bounds', () => {
    const tooLong = 'x'.repeat(129)
    const bad: [string, (s: AuthEventsAdminService) => Promise<unknown>][] = [
      ['an unknown key', (s) => s.purgeEvents({ ...INPUT, extra: 1 } as never, PLATFORM)],
      [
        'a tenant on an across purge',
        (s) => s.purgeEventsAcrossTenants({ ...ACROSS, tenantId: 't1' } as never, PLATFORM)
      ],
      ['no tenant', (s) => s.purgeEvents({ before: BEFORE, limit: 5 } as never, PLATFORM)],
      ['a null tenant', (s) => s.purgeEvents({ ...INPUT, tenantId: null } as never, PLATFORM)],
      [
        'a tenant that is not text',
        (s) => s.purgeEvents({ ...INPUT, tenantId: 7 } as never, PLATFORM)
      ],
      [
        'a tenant of 129 characters',
        (s) => s.purgeEvents({ ...INPUT, tenantId: tooLong }, PLATFORM)
      ],
      [
        'a tenant with a control character',
        (s) => s.purgeEvents({ ...INPUT, tenantId: 'a\nb' }, PLATFORM)
      ],
      [
        'a boundary in the future',
        (s) => s.purgeEvents({ ...INPUT, before: new Date(NOW + 1).toISOString() }, PLATFORM)
      ],
      [
        'a boundary that is a Date',
        (s) => s.purgeEvents({ ...INPUT, before: new Date(BEFORE) } as never, PLATFORM)
      ],
      [
        'a boundary that is not an instant',
        (s) => s.purgeEvents({ ...INPUT, before: 'yesterday' }, PLATFORM)
      ],
      ['no boundary', (s) => s.purgeEventsAcrossTenants({ limit: 5 } as never, PLATFORM)],
      ['a limit of 0', (s) => s.purgeEvents({ ...INPUT, limit: 0 }, PLATFORM)],
      [
        'a limit of 10,001',
        (s) => s.purgeEvents({ ...INPUT, limit: MAX_PURGE_LIMIT + 1 }, PLATFORM)
      ],
      ['a limit that is not an integer', (s) => s.purgeEvents({ ...INPUT, limit: 1.5 }, PLATFORM)],
      ['a limit that is text', (s) => s.purgeEvents({ ...INPUT, limit: '5' } as never, PLATFORM)],
      ['no limit', (s) => s.purgeEventsAcrossTenants({ before: BEFORE } as never, PLATFORM)],
      ['a body that is not an object', (s) => s.purgeEvents(null as never, PLATFORM)],
      ['a body that is a list', (s) => s.purgeEventsAcrossTenants([] as never, PLATFORM)]
    ]

    it.each(bad)(
      'refuses %s with 400 and asks neither the store nor the audit hook',
      async (_n, call) => {
        const h = harness()
        expect(await refusal(call(h.service))).toMatchObject({
          status: 400,
          code: 'auth.validation'
        })
        expect(h.purged).toEqual([])
        expect(h.seen).toEqual([])
      }
    )

    it('ignores a boundary planted on Object.prototype', async () => {
      const h = harness()
      Object.assign(Object.prototype, { before: BEFORE, limit: 5 })
      try {
        expect(
          (await refusal(h.service.purgeEventsAcrossTenants({} as never, PLATFORM))).status
        ).toBe(400)
      } finally {
        Reflect.deleteProperty(Object.prototype, 'before')
        Reflect.deleteProperty(Object.prototype, 'limit')
      }
      expect(h.purged).toEqual([])
    })
  })

  describe('the audit hook and the store configuration', () => {
    it('deletes nothing when the host has no audit hook', async () => {
      const h = harness({ hook: null })
      expect(await refusal(h.service.purgeEvents(INPUT, PLATFORM))).toMatchObject({
        status: 503,
        code: 'auth.audit_unavailable'
      })
      expect(h.purged).toEqual([])
    })

    it('deletes nothing when the hook fails on the requested event', async () => {
      const h = harness({
        hook: {
          onAdminAction: () => {
            throw new Error('down')
          }
        }
      })
      expect((await refusal(h.service.purgeEvents(INPUT, PLATFORM))).code).toBe('auth.audit_failed')
      expect(h.purged).toEqual([])
    })

    it('answers feature_not_configured when no repository is bound, and asks nothing', async () => {
      const h = harness({ store: false })
      expect((await refusal(h.service.purgeEventsAcrossTenants(ACROSS, PLATFORM))).code).toBe(
        'auth.feature_not_configured'
      )
      expect(h.seen).toEqual([])
    })
  })

  describe('a purge whose outcome is unknown', () => {
    const failed = (h: ReturnType<typeof harness>): void => {
      expect(h.purged).toHaveLength(1)
      expect(h.seen.map((e) => e.outcome)).toEqual(['requested', 'failed'])
      expect(h.seen[1]?.details).toMatchObject({ outcomeUnknown: true })
      expect(h.seen[1]?.details).not.toHaveProperty('deleted')
    }

    it('answers 503 once, without a retry, when the store throws', async () => {
      const h = harness({
        answer: async () => {
          throw new Error('boom')
        }
      })
      expect(await refusal(h.service.purgeEvents(INPUT, PLATFORM))).toMatchObject({
        status: 503,
        code: 'auth.service_unavailable'
      })
      failed(h)
    })

    it('answers 503 once when the store does not answer within timeoutMs', async () => {
      const h = harness({ answer: () => new Promise(() => undefined), timeoutMs: 20 })
      expect((await refusal(h.service.purgeEvents(INPUT, PLATFORM))).code).toBe(
        'auth.service_unavailable'
      )
      failed(h)
    })

    it.each([
      [-1],
      [101],
      [1.5],
      [Number.NaN],
      [Number.MAX_SAFE_INTEGER + 2],
      ['3'],
      [null],
      [undefined]
    ])(
      'answers 503 when the store answers %p, which is not a count from zero to the limit',
      async (answer) => {
        const h = harness({ answer })
        expect((await refusal(h.service.purgeEvents(INPUT, PLATFORM))).code).toBe(
          'auth.service_unavailable'
        )
        failed(h)
      }
    )

    it('does not let a failing closing hook change the answer', async () => {
      let n = 0
      const h = harness({
        hook: {
          onAdminAction: () => {
            n += 1
            if (n === 2) throw new Error('late')
          }
        }
      })
      await expect(h.service.purgeEvents(INPUT, PLATFORM)).resolves.toEqual({
        deleted: 3,
        isComplete: true
      })
    })
  })

  describe('over the reference store', () => {
    async function over(defects: Parameters<typeof brokenAuthEventAdapter>[0]) {
      const { repository } = brokenAuthEventAdapter(defects)
      for (let i = 1; i <= 3; i += 1) {
        await repository.append(record(i, { at: '2026-11-01T00:00:00.000Z' }))
      }
      await repository.append(record(9, { at: '2026-12-15T00:00:00.000Z' }))
      const seen: AdminAuditEvent[] = []
      const events = { enabled: true, timeoutMs: 5000 } as never
      const service = new AuthEventsAdminService(
        { events, hmacKey: KEY },
        repository,
        new AdminAuditRunner({ onAdminAction: (e) => void seen.push(e) })
      )
      return { service, seen }
    }

    it('deletes the older events up to the limit, and the next call finishes', async () => {
      const { service } = await over([])
      await expect(service.purgeEvents({ ...INPUT, limit: 2 }, PLATFORM)).resolves.toEqual({
        deleted: 2,
        isComplete: false
      })
      await expect(service.purgeEvents({ ...INPUT, limit: 2 }, PLATFORM)).resolves.toEqual({
        deleted: 1,
        isComplete: true
      })
    })

    it.each([['purgeIgnoresLimit'], ['purgeEmptyIsMinusOne']] as const)(
      'refuses a store with the defect %s, and records the outcome as unknown',
      async (defect) => {
        const { service, seen } = await over([defect])
        const limit = defect === 'purgeIgnoresLimit' ? 1 : 100
        const before = defect === 'purgeIgnoresLimit' ? BEFORE : '2026-10-01T00:00:00.000Z'
        const call = service.purgeEvents({ ...INPUT, before, limit }, PLATFORM)
        expect((await refusal(call)).code).toBe('auth.service_unavailable')
        expect(seen[1]?.details).toMatchObject({ outcomeUnknown: true })
      }
    )
  })
})
