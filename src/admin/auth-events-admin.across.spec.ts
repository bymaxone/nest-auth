/**
 * @fileoverview `AuthEventsAdminService.listEventsAcrossTenants`: only a platform actor reads, the tenants are bounded, each
 * view names its tenant, and the cursor is bound to the tenants the read named.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { openCursor, sealCursor } from './auth-events-admin-cursor'
import {
  KEY,
  MEMBER,
  OTHER,
  PLATFORM,
  QUERY,
  SYSTEM,
  record,
  refusal,
  rig
} from './auth-events-admin.rig.spec'

const { tenantId: _tenant, ...WINDOW_ONLY } = QUERY
const ACROSS = { ...WINDOW_ONLY, tenantIds: ['t1', 't2'] }

describe('AuthEventsAdminService.listEventsAcrossTenants', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('asks the store for the tenants named, with no single tenant', async () => {
    const r = rig({ items: [record(1)] })
    await r.service.listEventsAcrossTenants(ACROSS, PLATFORM)
    expect(r.calls).toEqual([
      { from: QUERY.from, to: QUERY.to, tenantIds: ['t1', 't2'], limit: 50 }
    ])
  })

  it('asks the store for no tenant at all when none is named', async () => {
    const r = rig()
    await r.service.listEventsAcrossTenants(WINDOW_ONLY, PLATFORM)
    expect(r.calls[0]).toEqual({ from: QUERY.from, to: QUERY.to, limit: 50 })
  })

  it('names the tenant of every view, the platform plane included as the empty tenant', async () => {
    const r = rig({
      items: [record(1), record(2, { tenantId: 't2' }), record(3, { tenantId: '' })]
    })
    const page = await r.service.listEventsAcrossTenants(WINDOW_ONLY, PLATFORM)
    expect(page.items.map((item) => item.tenantId)).toEqual(['t1', 't2', ''])
  })

  it('shows the network and the handle of an address, never the address', async () => {
    const r = rig({ items: [record(1)] })
    const page = await r.service.listEventsAcrossTenants(ACROSS, PLATFORM)
    expect(page.items[0]).toMatchObject({ ipMasked: '198.51.100.x' })
    expect(JSON.stringify(page)).not.toContain('198.51.100.1"')
  })

  // Scenario: a caller that is not a platform actor.
  // Expected: the refusal, with the store never asked and nothing audited.
  it.each([
    ['a dashboard actor', MEMBER, 403],
    ['a dashboard actor of another tenant', OTHER, 403],
    ['the system caller', SYSTEM, 403],
    ['an actor that is not an object', 'root', 400],
    ['an actor with no plane', { userId: 'x', role: 'r' }, 400]
  ])('refuses %s before the store or the audit hook', async (_name, actor, status) => {
    const r = rig({ items: [record(1)] })
    const refused = await refusal(r.service.listEventsAcrossTenants(ACROSS, actor as never))
    expect(refused.status).toBe(status)
    expect(r.calls).toHaveLength(0)
    expect(r.seen).toHaveLength(0)
  })

  it('refuses a dashboard actor when its tenant is planted on Object.prototype', async () => {
    const r = rig({ items: [record(1)] })
    Object.defineProperty(Object.prototype, 'tenantId', {
      value: MEMBER.tenantId,
      configurable: true
    })
    try {
      const refused = await refusal(r.service.listEventsAcrossTenants(ACROSS, MEMBER as never))
      expect(refused.status).toBe(403)
      expect(refused.code).toBe('auth.forbidden')
      expect(r.calls).toEqual([])
    } finally {
      delete (Object.prototype as { tenantId?: string }).tenantId
    }
  })

  // Scenario: a list of tenants that breaks its bounds.
  // Expected: 400 before the store or the audit hook.
  it.each([
    ['an empty list', []],
    ['51 tenants', Array.from({ length: 51 }, (_, n) => `t${n}`)],
    ['a repeated tenant', ['t1', 't1']],
    ['an empty id', ['']],
    ['an id of 129 characters', ['x'.repeat(129)]],
    ['an id with a control character', ['t\n1']],
    ['an id that is not text', [7]],
    ['text instead of a list', 't1'],
    ['null', null]
  ])('refuses %s before the store or the audit hook', async (_name, tenantIds) => {
    const r = rig()
    const refused = await refusal(
      r.service.listEventsAcrossTenants({ ...WINDOW_ONLY, tenantIds } as never, PLATFORM)
    )
    expect(refused.status).toBe(400)
    expect(r.calls).toHaveLength(0)
    expect(r.seen).toHaveLength(0)
  })

  it('accepts 50 tenants and ids of 128 characters', async () => {
    const r = rig()
    const ids = Array.from({ length: 49 }, (_, n) => `t${n}`)
    await r.service.listEventsAcrossTenants(
      { ...WINDOW_ONLY, tenantIds: [...ids, 'x'.repeat(128)] },
      PLATFORM
    )
    expect(r.calls[0]?.tenantIds).toHaveLength(50)
  })

  it('refuses a single `tenantId` on a read across tenants, and a `tenantIds` list on a read of one', async () => {
    const r = rig()
    const across = await refusal(
      r.service.listEventsAcrossTenants({ ...WINDOW_ONLY, tenantId: 't1' } as never, PLATFORM)
    )
    const one = await refusal(
      r.service.listEvents({ ...QUERY, tenantIds: ['t1'] } as never, MEMBER)
    )
    expect([across.status, one.status]).toEqual([400, 400])
    expect(r.calls).toHaveLength(0)
  })

  // Scenario: the store answers rows outside the tenants named, and one whose tenant is not text.
  // Expected: they are left out and counted.
  it('leaves out a row of a tenant that was not named, and one whose tenant is not text', async () => {
    const r = rig({
      items: [record(1), record(2, { tenantId: 't9' }), record(3, { tenantId: 7 as never })]
    })
    const page = await r.service.listEventsAcrossTenants(ACROSS, PLATFORM)
    expect(page.items.map((item) => item.id)).toEqual(['e1'])
    expect(r.seen[1]).toMatchObject({ details: { returned: 1, dropped: 2 } })
  })

  it('leaves out a row of the platform plane when tenants are named, and keeps it when none is', async () => {
    const named = rig({ items: [record(1, { tenantId: '' })] })
    const none = rig({ items: [record(1, { tenantId: '' })] })
    expect((await named.service.listEventsAcrossTenants(ACROSS, PLATFORM)).items).toHaveLength(0)
    expect((await none.service.listEventsAcrossTenants(WINDOW_ONLY, PLATFORM)).items).toHaveLength(
      1
    )
  })

  it('leaves out a row whose tenant is not text when no tenant is named', async () => {
    const r = rig({ items: [record(1, { tenantId: null as never }), record(2)] })
    const page = await r.service.listEventsAcrossTenants(WINDOW_ONLY, PLATFORM)
    expect(page.items.map((item) => item.id)).toEqual(['e2'])
  })

  it('reads every tenant when `tenantIds` is an own `undefined`, like an absent key', async () => {
    const r = rig({ items: [record(1), record(2, { tenantId: '' })] })
    const page = await r.service.listEventsAcrossTenants(
      { ...WINDOW_ONLY, tenantIds: undefined } as never,
      PLATFORM
    )
    expect(r.calls[0]).not.toHaveProperty('tenantIds')
    expect(page.items.map((item) => item.id)).toEqual(['e1', 'e2'])
  })

  // Scenario: a store that edits the tenant list it was handed, then answers rows of tenants that were not named.
  // Expected: those rows are left out, and the cursor still opens for the tenants the caller named.
  it('keeps the tenants it checks and seals apart from the list the store was handed', async () => {
    const r = rig({ nextCursor: 'store-1' })
    r.answer.value = async () => {
      ;(r.calls[0]?.tenantIds as string[]).push('', 't9')
      return {
        items: [record(1, { tenantId: '' }), record(2, { tenantId: 't9' })],
        nextCursor: 'store-1'
      }
    }
    const one = await r.service.listEventsAcrossTenants(ACROSS, PLATFORM)
    expect(one.items).toHaveLength(0)
    r.answer.value = { items: [], nextCursor: null }
    await r.service.listEventsAcrossTenants(
      { ...ACROSS, cursor: one.nextCursor as string },
      PLATFORM
    )
    expect(r.calls[1]?.cursor).toBe('store-1')
  })

  it('keeps at most `limit` rows and counts the rest as dropped', async () => {
    const r = rig({ items: [record(1), record(2), record(3)] })
    const page = await r.service.listEventsAcrossTenants({ ...ACROSS, limit: 2 }, PLATFORM)
    expect(page.items).toHaveLength(2)
    expect(r.seen[1]).toMatchObject({ details: { returned: 2, dropped: 1 } })
  })

  describe('the audit trail', () => {
    it('records the scope and the count of tenants, never a tenant id or a filter value', async () => {
      const r = rig({ items: [record(1)] })
      await r.service.listEventsAcrossTenants(
        { ...ACROSS, email: 'ana@example.com', ip: '198.51.100.1' },
        PLATFORM
      )
      expect(r.seen[0]).toMatchObject({
        action: 'auth.events.read',
        target: { type: 'auth_events' },
        details: { scope: 'tenants', tenantCount: 2, hasCursor: false }
      })
      expect(r.seen[0]?.target).not.toHaveProperty('tenantId')
      expect(JSON.stringify(r.seen)).not.toMatch(/t1|t2|ana@|198\.51/)
    })

    it('records the scope `all` and a count of zero when no tenant is named', async () => {
      const r = rig()
      await r.service.listEventsAcrossTenants(WINDOW_ONLY, PLATFORM)
      expect(r.seen[0]).toMatchObject({ details: { scope: 'all', tenantCount: 0 } })
    })

    it('answers 503 and never asks the store when there is no audit hook', async () => {
      const r = rig({ hook: null })
      const refused = await refusal(r.service.listEventsAcrossTenants(ACROSS, PLATFORM))
      expect(refused.status).toBe(503)
      expect(r.calls).toHaveLength(0)
    })
  })

  describe('the cursor', () => {
    async function firstPage(r: ReturnType<typeof rig>, input: object): Promise<string> {
      r.answer.value = { items: [record(1)], nextCursor: 'store-1' }
      const page = await r.service.listEventsAcrossTenants(input as never, PLATFORM)
      return page.nextCursor as string
    }

    it('hands the store its own cursor back on the same tenants, in any order', async () => {
      const r = rig()
      const cursor = await firstPage(r, ACROSS)
      await r.service.listEventsAcrossTenants(
        { ...ACROSS, tenantIds: ['t2', 't1'], cursor },
        PLATFORM
      )
      expect(r.calls.at(-1)?.cursor).toBe('store-1')
    })

    // Scenario: a cursor issued for one scope, handed to a read of another.
    // Expected: the read restarts at the first page.
    it.each([
      ['another tenant set', { ...ACROSS, tenantIds: ['t1', 't3'] }],
      ['a smaller tenant set', { ...ACROSS, tenantIds: ['t1'] }],
      ['every tenant', WINDOW_ONLY]
    ])('restarts at the first page when the tenants become %s', async (_name, next) => {
      const r = rig()
      const cursor = await firstPage(r, ACROSS)
      await r.service.listEventsAcrossTenants({ ...next, cursor } as never, PLATFORM)
      expect(r.calls.at(-1)).not.toHaveProperty('cursor')
    })

    it('restarts when a cursor of every tenant is handed to a read that names tenants', async () => {
      const r = rig()
      const cursor = await firstPage(r, WINDOW_ONLY)
      await r.service.listEventsAcrossTenants({ ...ACROSS, cursor }, PLATFORM)
      expect(r.calls.at(-1)).not.toHaveProperty('cursor')
    })

    it('restarts when a cursor of one tenant is handed to a read across tenants', async () => {
      const r = rig()
      r.answer.value = { items: [record(1)], nextCursor: 'store-1' }
      const one = await r.service.listEvents(QUERY, MEMBER)
      await r.service.listEventsAcrossTenants(
        { ...WINDOW_ONLY, tenantIds: ['t1'], cursor: one.nextCursor as string },
        PLATFORM
      )
      expect(r.calls.at(-1)).not.toHaveProperty('cursor')
    })

    it('seals a cursor that opens only for the same kind of scope and the same tenants', () => {
      const filter = { from: QUERY.from, to: QUERY.to }
      const window = [Date.parse(QUERY.from), Date.parse(QUERY.to)] as const
      const set = { kind: 'tenants', tenantIds: ['b', 'a'] } as const
      const sealed = sealCursor(KEY, set, filter, window, 'c1')
      expect(
        openCursor(KEY, { kind: 'tenants', tenantIds: ['a', 'b'] }, filter, window, sealed)
      ).toBe('c1')
      expect(openCursor(KEY, { kind: 'all' }, filter, window, sealed)).toBeUndefined()
      expect(
        openCursor(KEY, { kind: 'tenants', tenantIds: ['a', 'b,c'] }, filter, window, sealed)
      ).toBeUndefined()
    })
  })
})
