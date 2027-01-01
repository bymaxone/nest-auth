/**
 * @fileoverview The audited export of the authentication event log: who may export, what an export takes, how it pages and
 * stops, what the audit trail records on each way an export ends, and a store that answers wrongly.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import type { AdminAuditEvent, AuthEventRecord, IAuthHooks } from '@bymax-one/nest-auth'

import { brokenAuthEventAdapter } from '../testing/__tests__/broken-auth-event-store'
import { AdminAuditRunner } from './admin-audit-runner'
import { AuthEventsAdminService } from './auth-events-admin.service'
import type { AuthEventView, AuthEventsExportResult } from './auth-events-admin.types'
import {
  KEY,
  MEMBER,
  OTHER,
  PLATFORM,
  QUERY,
  SYSTEM,
  gatedHook,
  record,
  refusal,
  stillPending
} from './auth-events-admin.rig.spec'

interface Call {
  params: Record<string, unknown>
  signal: AbortSignal | undefined
}
type Answer = ((call: Call, index: number) => unknown) | object

const page = (items: AuthEventRecord[], nextCursor: string | null) => ({ items, nextCursor })
const INPUT = { ...QUERY }

function harness(
  over: {
    answer?: Answer
    max?: number
    maxLimit?: number
    timeoutMs?: number
    hook?: IAuthHooks | null
    store?: unknown
  } = {}
) {
  const calls: Call[] = []
  const seen: AdminAuditEvent[] = []
  const order: string[] = []
  const store = over.store ?? {
    list: async (params: Record<string, unknown>, options?: { signal?: AbortSignal }) => {
      const call = { params, signal: options?.signal }
      order.push('store')
      calls.push(call)
      const answer = over.answer
      return typeof answer === 'function'
        ? await (answer as (c: Call, i: number) => unknown)(call, calls.length - 1)
        : answer
    }
  }
  const events = {
    enabled: true,
    storeIp: 'full',
    maxWindowMs: 31 * 86_400_000,
    maxLimit: over.maxLimit ?? 200,
    defaultLimit: 50,
    maxExportRows: over.max ?? 10_000,
    timeoutMs: over.timeoutMs ?? 5000
  } as never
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
    store as never,
    new AdminAuditRunner(hooks)
  )
  return { service, calls, seen, order }
}

/** Pulls every row with `next()`, so the summary is read. */
async function drain(
  it: AsyncGenerator<AuthEventView, AuthEventsExportResult, undefined>
): Promise<{ items: AuthEventView[]; result: AuthEventsExportResult }> {
  const items: AuthEventView[] = []
  for (;;) {
    const step = await it.next()
    if (step.done === true) return { items, result: step.value }
    items.push(step.value)
  }
}

const outcomes = (seen: AdminAuditEvent[]): string[] => seen.map((e) => e.outcome)

describe('AuthEventsAdminService.exportEvents', () => {
  describe('paging, the cap and what is recorded', () => {
    it('walks the pages with its own cursor and returns the rows newest first, masked', async () => {
      const pages = [page([record(1), record(2)], 'c1'), page([record(3)], null)]
      const h = harness({ answer: (_c, i) => pages[i], maxLimit: 2 })
      const { items, result } = await drain(h.service.exportEvents(INPUT, MEMBER))
      expect(items.map((v) => v.id)).toEqual(['e1', 'e2', 'e3'])
      expect(result).toEqual({ rows: 3, truncated: false })
      expect(JSON.stringify(items)).not.toContain('198.51.100.1"')
      expect(h.calls.map((c) => c.params.cursor)).toEqual([undefined, 'c1'])
      expect(h.calls[0]?.params).toEqual({
        from: QUERY.from,
        to: QUERY.to,
        tenantId: 't1',
        limit: 2
      })
      expect(h.calls[0]?.signal).toBeInstanceOf(AbortSignal)
      expect(outcomes(h.seen)).toEqual(['requested', 'succeeded'])
      expect(h.seen[0]).toMatchObject({
        action: 'auth.events.exported',
        target: { type: 'auth_events', tenantId: 't1' },
        details: { scope: 'tenant', from: QUERY.from, to: QUERY.to, filters: '', maxRows: 10_000 }
      })
      expect(h.seen[1]?.details).toMatchObject({ rows: 3, truncated: false, completed: true })
    })

    it('records the names of the filters and never their values', async () => {
      const h = harness({ answer: page([], null) })
      await drain(
        h.service.exportEvents({ ...INPUT, email: 'a@example.com', userId: 'u1' }, MEMBER)
      )
      const details = JSON.stringify(h.seen[0]?.details)
      expect(h.seen[0]?.details).toMatchObject({ filters: 'email,userId' })
      expect(details).not.toContain('a@example.com')
      expect(details).not.toContain('u1')
    })

    it('asks one row more than the cap needs, and sets truncated only when it comes', async () => {
      const h = harness({
        answer: page([record(1), record(2), record(3), record(4)], null),
        max: 3
      })
      const { items, result } = await drain(h.service.exportEvents(INPUT, MEMBER))
      expect(h.calls[0]?.params.limit).toBe(4)
      expect(items).toHaveLength(3)
      expect(result).toEqual({ rows: 3, truncated: true })
      expect(h.seen[1]?.details).toMatchObject({ rows: 3, truncated: true, completed: true })
    })

    it('does not truncate when the log holds exactly the cap, even if the store names a cursor after it', async () => {
      const pages = [page([record(1), record(2)], 'c1'), page([], null)]
      const h = harness({ answer: (_c, i) => pages[i], max: 2 })
      const { result } = await drain(h.service.exportEvents(INPUT, MEMBER))
      expect(result).toEqual({ rows: 2, truncated: false })
      expect(h.calls.map((c) => c.params.limit)).toEqual([3, 1])
    })

    it('asks for the page size or the room left, whichever is smaller', async () => {
      const pages = [
        page([record(1), record(2)], 'c1'),
        page([record(3), record(4)], 'c2'),
        page([record(5)], null)
      ]
      const h = harness({ answer: (_c, i) => pages[i], maxLimit: 2, max: 5 })
      await drain(h.service.exportEvents(INPUT, MEMBER))
      expect(h.calls.map((c) => c.params.limit)).toEqual([2, 2, 2])
    })

    it('leaves a row outside the scope out, counts it, and warns', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      const h = harness({ answer: page([record(1), record(2, { tenantId: 't9' })], null) })
      const { items } = await drain(h.service.exportEvents(INPUT, MEMBER))
      expect(items.map((v) => v.id)).toEqual(['e1'])
      expect(h.seen[1]?.details).toMatchObject({ rows: 1, dropped: 1 })
      expect(warn).toHaveBeenCalledWith('AUTH_EVENTS_STORE_OUT_OF_SCOPE')
      expect(warn).toHaveBeenCalledTimes(1)
      warn.mockRestore()
    })

    it('does not warn when no page leaves a row out', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      const pages = [page([record(1), record(2)], 'c1'), page([record(3)], null)]
      const h = harness({ answer: (_c, i) => pages[i], maxLimit: 2 })
      await drain(h.service.exportEvents(INPUT, MEMBER))
      expect(h.calls).toHaveLength(2)
      expect(warn).not.toHaveBeenCalled()
      warn.mockRestore()
    })

    it('completes when the rows left out total exactly the cap', async () => {
      const out = [1, 2, 3].map((n) => record(n, { tenantId: 't9' }))
      const h = harness({ answer: page(out, null), max: 3 })
      const { items, result } = await drain(h.service.exportEvents(INPUT, MEMBER))
      expect(items).toEqual([])
      expect(result).toEqual({ rows: 0, truncated: false })
      expect(h.seen[1]?.details).toMatchObject({ rows: 0, dropped: 3, completed: true })
    })

    it('refuses the page whose rows left out pass the cap by one', async () => {
      const out = [1, 2, 3, 4].map((n) => record(n, { tenantId: 't9' }))
      const h = harness({ answer: page(out, null), max: 3 })
      expect((await refusal(drain(h.service.exportEvents(INPUT, MEMBER)))).status).toBe(503)
      expect(h.seen[1]).toMatchObject({ outcome: 'failed', details: { dropped: 4 } })
    })

    it('answers a malformed page with the refusal itself, not one wrapped around it', async () => {
      const h = harness({ answer: { items: 'not a list', nextCursor: null } })
      const refused = await refusal(drain(h.service.exportEvents(INPUT, MEMBER)))
      expect(refused.status).toBe(503)
      expect(refused.error.cause).toBeUndefined()
    })
  })

  describe('how an export ends', () => {
    describe.each([
      [
        'the consumer stops',
        async (it: AsyncGenerator<AuthEventView, AuthEventsExportResult, undefined>) => {
          await it.next()
          return it.return({ rows: 0, truncated: false })
        },
        page([record(1), record(2)], null)
      ],
      [
        'a page fails',
        async (it: AsyncGenerator<AuthEventView, AuthEventsExportResult, undefined>) =>
          refusal(drain(it)),
        () => Promise.reject(new Error('boom'))
      ],
      [
        'the last page is read',
        async (it: AsyncGenerator<AuthEventView, AuthEventsExportResult, undefined>) => drain(it),
        page([record(1)], null)
      ]
    ])('when %s', (_name, end, answer) => {
      it('holds the end of the iteration until the closing event is recorded', async () => {
        const gate = gatedHook()
        const h = harness({ answer: answer as Answer, hook: gate.hook })
        const ended = end(h.service.exportEvents(INPUT, MEMBER))
        expect(await stillPending(ended)).toBe(true)
        expect(gate.held()).toBe(1)
        gate.release()
        await ended
        expect(await stillPending(ended)).toBe(false)
      })
    })

    describe('the listener on the caller signal', () => {
      const watched = () => {
        const signal = new AbortController().signal
        const added = jest.spyOn(signal, 'addEventListener')
        const removed = jest.spyOn(signal, 'removeEventListener')
        const abortListeners = (spy: jest.SpyInstance): unknown[] =>
          spy.mock.calls.filter(([type]) => type === 'abort').map(([, listener]) => listener)
        return {
          signal,
          added: () => abortListeners(added),
          removed: () => abortListeners(removed)
        }
      }

      it('is taken off after every page that was answered', async () => {
        const w = watched()
        const pages = [page([record(1)], 'c1'), page([record(2)], 'c2'), page([record(3)], null)]
        const h = harness({ answer: (_c, i) => pages[i] })
        await drain(h.service.exportEvents({ ...INPUT, signal: w.signal }, MEMBER))
        expect(w.added().length).toBeGreaterThan(0)
        expect(w.removed()).toEqual(w.added())
      })

      it('is taken off after a page that timed out', async () => {
        const w = watched()
        const h = harness({ answer: () => new Promise(() => undefined), timeoutMs: 30 })
        await refusal(drain(h.service.exportEvents({ ...INPUT, signal: w.signal }, MEMBER)))
        expect(w.added().length).toBeGreaterThan(0)
        expect(w.removed()).toEqual(w.added())
      })
    })

    it('ends with the reason of a signal the store aborted while it was being asked, though it never answers', async () => {
      const controller = new AbortController()
      const h = harness({
        answer: () => {
          controller.abort(new Error('during the call'))
          return new Promise(() => undefined)
        },
        timeoutMs: 200
      })
      await expect(
        drain(h.service.exportEvents({ ...INPUT, signal: controller.signal }, MEMBER))
      ).rejects.toThrow('during the call')
      expect(outcomes(h.seen)).toEqual(['requested', 'failed'])
    })

    it('records requested, then each page and its rows, then the closing event, on a whole export', async () => {
      const pages = [page([record(1), record(2)], 'c1'), page([record(3)], null)]
      const h = harness({ answer: (_c, i) => pages[i], maxLimit: 2 })
      for await (const view of h.service.exportEvents(INPUT, MEMBER)) h.order.push(`row:${view.id}`)
      expect(h.order).toEqual([
        'audit:requested',
        'store',
        'row:e1',
        'row:e2',
        'store',
        'row:e3',
        'audit:succeeded'
      ])
    })

    it('records requested, then the pages before the failure, then failed, when a later page throws', async () => {
      const h = harness({
        answer: (_c, i) => (i === 0 ? page([record(1)], 'c1') : Promise.reject(new Error('boom')))
      })
      await refusal(
        (async () => {
          for await (const view of h.service.exportEvents(INPUT, MEMBER))
            h.order.push(`row:${view.id}`)
        })()
      )
      expect(h.order).toEqual(['audit:requested', 'store', 'row:e1', 'store', 'audit:failed'])
    })

    it('closes succeeded with completed false when the consumer stops, and waits for the record', async () => {
      const h = harness({ answer: page([record(1), record(2)], null) })
      for await (const view of h.service.exportEvents(INPUT, MEMBER)) {
        expect(view.id).toBe('e1')
        break
      }
      expect(outcomes(h.seen)).toEqual(['requested', 'succeeded'])
      expect(h.seen[1]?.details).toMatchObject({ rows: 1, completed: false })
    })

    it('records nothing until the first row is pulled, and only requested for an iterator left open', async () => {
      const h = harness({ answer: page([record(1)], null) })
      const it = h.service.exportEvents(INPUT, MEMBER)
      expect(h.seen).toEqual([])
      expect(h.calls).toEqual([])
      await it.next()
      expect(outcomes(h.seen)).toEqual(['requested'])
    })

    it('throws the reason of a signal aborted before the first pull, with nothing recorded or read', async () => {
      const h = harness({ answer: page([record(1)], null) })
      const controller = new AbortController()
      controller.abort(new Error('stop'))
      await expect(
        drain(h.service.exportEvents({ ...INPUT, signal: controller.signal }, MEMBER))
      ).rejects.toThrow('stop')
      expect(h.seen).toEqual([])
      expect(h.calls).toEqual([])
    })

    it('throws the reason of a signal aborted between rows, closes failed, and returns no summary', async () => {
      const h = harness({ answer: page([record(1), record(2)], null) })
      const controller = new AbortController()
      const it = h.service.exportEvents({ ...INPUT, signal: controller.signal }, MEMBER)
      expect((await it.next()).done).toBe(false)
      controller.abort(new Error('cut'))
      await expect(it.next()).rejects.toThrow('cut')
      expect(outcomes(h.seen)).toEqual(['requested', 'failed'])
      expect(h.seen[1]?.details).toMatchObject({ rows: 1, completed: false })
    })

    it('ends a page the store never answers at once, with the signal reason and a signal the store sees aborted', async () => {
      const h = harness({ answer: () => new Promise(() => undefined) })
      const controller = new AbortController()
      const pending = drain(h.service.exportEvents({ ...INPUT, signal: controller.signal }, MEMBER))
      await new Promise((r) => setTimeout(r, 10))
      controller.abort(new Error('mid'))
      await expect(pending).rejects.toThrow('mid')
      expect(h.calls[0]?.signal?.aborted).toBe(true)
      expect(outcomes(h.seen)).toEqual(['requested', 'failed'])
    })

    it('finishes succeeded when the abort lands after the last row', async () => {
      const h = harness({ answer: page([record(1)], null) })
      const controller = new AbortController()
      const it = h.service.exportEvents({ ...INPUT, signal: controller.signal }, MEMBER)
      await it.next()
      controller.abort(new Error('late'))
      await expect(it.next()).resolves.toEqual({ done: true, value: { rows: 1, truncated: false } })
      expect(h.seen[1]?.details).toMatchObject({ completed: true })
    })
  })

  describe('a store that cannot be trusted', () => {
    const failed = (h: ReturnType<typeof harness>, rows = 0): void => {
      expect(outcomes(h.seen)).toEqual(['requested', 'failed'])
      expect(h.seen[1]?.details).toMatchObject({ rows, completed: false })
    }

    it('answers 503 and closes failed when the store throws', async () => {
      const h = harness({ answer: () => Promise.reject(new Error('boom')) })
      expect(await refusal(drain(h.service.exportEvents(INPUT, MEMBER)))).toMatchObject({
        status: 503,
        code: 'auth.service_unavailable'
      })
      failed(h)
    })

    it('answers 503 with the original as cause when a row throws as it is read, and closes failed', async () => {
      const boom = new Error('getter exploded')
      const row = Object.defineProperty({ ...record(1) }, 'id', {
        get: () => {
          throw boom
        },
        enumerable: true
      })
      const h = harness({ answer: page([row], null) })
      const refused = await refusal(drain(h.service.exportEvents(INPUT, MEMBER)))
      expect(refused).toMatchObject({ status: 503, code: 'auth.service_unavailable' })
      expect(refused.error.cause).toBe(boom)
      failed(h)
    })

    it('answers 503 with the original as cause when the page getter throws, and closes failed', async () => {
      const boom = new Error('page exploded')
      const answer = Object.defineProperty({}, 'items', {
        get: () => {
          throw boom
        }
      })
      const h = harness({ answer })
      const refused = await refusal(drain(h.service.exportEvents(INPUT, MEMBER)))
      expect(refused).toMatchObject({ status: 503, code: 'auth.service_unavailable' })
      expect(refused.error.cause).toBe(boom)
      failed(h)
    })

    it('answers 503 for a page that is not a page', async () => {
      const h = harness({ answer: { items: 'x', nextCursor: null } })
      expect((await refusal(drain(h.service.exportEvents(INPUT, MEMBER)))).status).toBe(503)
      failed(h)
    })

    it('ends the export when one page does not answer within timeoutMs, after the pages before it', async () => {
      const pages = [page([record(1)], 'c1')]
      const h = harness({
        answer: (_c, i) => pages[i] ?? new Promise(() => undefined),
        timeoutMs: 30
      })
      expect((await refusal(drain(h.service.exportEvents(INPUT, MEMBER)))).code).toBe(
        'auth.service_unavailable'
      )
      failed(h, 1)
      expect(h.calls).toHaveLength(2)
    })

    it('refuses a cursor it was already given', async () => {
      const pages = [page([record(1)], 'c1'), page([record(2)], 'c2'), page([record(3)], 'c1')]
      const h = harness({ answer: (_c, i) => pages[i], max: 100 })
      expect((await refusal(drain(h.service.exportEvents(INPUT, MEMBER)))).status).toBe(503)
      failed(h, 2)
    })

    it('refuses a store that answers the cursor it was just sent', async () => {
      const pages = [page([record(1)], 'c1'), page([record(2)], 'c1')]
      const h = harness({ answer: (_c, i) => pages[i], max: 100 })
      expect((await refusal(drain(h.service.exportEvents(INPUT, MEMBER)))).status).toBe(503)
    })

    it('refuses an empty page that names a cursor', async () => {
      const h = harness({ answer: page([], 'c1') })
      expect((await refusal(drain(h.service.exportEvents(INPUT, MEMBER)))).status).toBe(503)
      failed(h)
      expect(h.calls).toHaveLength(1)
    })

    it('ends a store that only ever returns rows outside the scope, after as many as the cap', async () => {
      const h = harness({
        answer: (_c, i) =>
          page([record(i, { tenantId: 't9' }), record(i + 100, { tenantId: 't9' })], `c${i}`),
        max: 3
      })
      expect((await refusal(drain(h.service.exportEvents(INPUT, MEMBER)))).status).toBe(503)
      expect(h.calls).toHaveLength(2)
      failed(h)
    })

    it('counts the rows of the page that crossed the drop cap in the failed record', async () => {
      const h = harness({
        answer: (_c, i) =>
          page([record(i, { tenantId: 't9' }), record(i + 100, { tenantId: 't9' })], `c${i}`),
        max: 3
      })
      expect((await refusal(drain(h.service.exportEvents(INPUT, MEMBER)))).status).toBe(503)
      expect(h.seen[1]?.details).toMatchObject({ rows: 0, dropped: 4, completed: false })
    })

    it('counts the row a page left out in the failed record when the page repeats a cursor', async () => {
      const pages = [
        page([record(1)], 'c1'),
        page([record(2), record(3, { tenantId: 't9' })], 'c1')
      ]
      const h = harness({ answer: (_c, i) => pages[i], max: 100 })
      expect((await refusal(drain(h.service.exportEvents(INPUT, MEMBER)))).status).toBe(503)
      expect(h.seen[1]?.details).toMatchObject({ rows: 1, dropped: 1, completed: false })
    })

    it('refuses a page with more rows than it was asked for, before yielding any row of it or logging a drop', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      const pages = [
        page(
          [1, 2, 3, 4].map((n) => record(n)),
          'c1'
        ),
        page([record(5)], null)
      ]
      const h = harness({ answer: (_c, i) => pages[i], maxLimit: 2 })
      const seenRows: string[] = []
      const it = h.service.exportEvents(INPUT, MEMBER)
      await expect(
        (async () => {
          for (;;) {
            const step = await it.next()
            if (step.done === true) return
            seenRows.push(step.value.id)
          }
        })()
      ).rejects.toMatchObject({ status: 503 })
      expect(seenRows).toEqual([])
      expect(h.calls).toHaveLength(1)
      expect(outcomes(h.seen)).toEqual(['requested', 'failed'])
      expect(warn).not.toHaveBeenCalled()
      warn.mockRestore()
    })

    it('does not refuse a page of exactly the rows asked for', async () => {
      const h = harness({
        answer: page(
          [1, 2].map((n) => record(n)),
          null
        ),
        maxLimit: 2
      })
      const { items } = await drain(h.service.exportEvents(INPUT, MEMBER))
      expect(items).toHaveLength(2)
    })

    it('keeps no deadline for the whole export: pages that each answer in time but together take longer all come out', async () => {
      const slow = async (rows: AuthEventRecord[], next: string | null) => {
        await new Promise((r) => setTimeout(r, 120))
        return page(rows, next)
      }
      const h = harness({
        answer: (_c, i) => (i === 0 ? slow([record(1)], 'c1') : slow([record(2)], null)),
        timeoutMs: 200,
        maxLimit: 1
      })
      const { items } = await drain(h.service.exportEvents(INPUT, MEMBER))
      expect(items.map((v) => v.id)).toEqual(['e1', 'e2'])
    })
  })

  describe('who may export and what an export takes', () => {
    const sync = (call: () => unknown): { status: number; code: string } => {
      try {
        call()
      } catch (error) {
        const e = error as {
          getStatus: () => number
          getResponse: () => { error: { code: string } }
        }
        return { status: e.getStatus(), code: e.getResponse().error.code }
      }
      throw new Error('The call did not throw.')
    }

    it('lets a dashboard actor of the tenant and a platform actor export', async () => {
      for (const actor of [MEMBER, PLATFORM]) {
        const h = harness({ answer: page([record(1)], null) })
        await expect(drain(h.service.exportEvents(INPUT, actor))).resolves.toBeDefined()
      }
    })

    it('refuses a dashboard actor of another tenant and the system caller, at the call, before anything is read', () => {
      for (const actor of [OTHER, SYSTEM]) {
        const h = harness({ answer: page([], null) })
        expect(sync(() => h.service.exportEvents(INPUT, actor as never))).toEqual({
          status: 403,
          code: 'auth.forbidden'
        })
        expect(h.calls).toEqual([])
        expect(h.seen).toEqual([])
      }
    })

    it('reads the platform plane for a platform actor only', async () => {
      const h = harness({ answer: page([record(1, { tenantId: '', plane: 'platform' })], null) })
      const { items } = await drain(h.service.exportEvents({ ...INPUT, tenantId: '' }, PLATFORM))
      expect(items).toHaveLength(1)
      expect(h.calls[0]?.params.tenantId).toBe('')
      expect(h.seen[0]?.target).toEqual({ type: 'auth_events', tenantId: '' })
      for (const actor of [MEMBER, OTHER, SYSTEM]) {
        expect(
          sync(() => h.service.exportEvents({ ...INPUT, tenantId: '' }, actor as never)).status
        ).toBe(403)
      }
    })

    it('refuses a dashboard actor on the platform plane with its tenant planted on Object.prototype', () => {
      const h = harness({ answer: page([], null) })
      Object.assign(Object.prototype, { tenantId: MEMBER.tenantId })
      try {
        expect(sync(() => h.service.exportEvents({ ...INPUT, tenantId: '' }, MEMBER)).status).toBe(
          403
        )
      } finally {
        Reflect.deleteProperty(Object.prototype, 'tenantId')
      }
      expect(h.calls).toEqual([])
    })

    const bad: [string, Record<string, unknown>][] = [
      ['a limit', { limit: 10 }],
      ['a cursor', { cursor: 'x' }],
      ['a signal that is not a signal', { signal: {} }],
      ['an unknown key', { extra: 1 }],
      ['a window that is empty', { to: QUERY.from }],
      ['no tenant', { tenantId: undefined }]
    ]
    it.each(bad)('refuses %s with 400, at the call', (_n, extra) => {
      const h = harness({ answer: page([], null) })
      expect(
        sync(() => h.service.exportEvents({ ...INPUT, ...extra } as never, MEMBER))
      ).toMatchObject({
        status: 400
      })
      expect(h.calls).toEqual([])
      expect(h.seen).toEqual([])
    })

    it('refuses a body that is not an object', () => {
      const h = harness()
      expect(sync(() => h.service.exportEvents(null as never, MEMBER)).status).toBe(400)
      expect(sync(() => h.service.exportEvents([] as never, MEMBER)).status).toBe(400)
    })

    it('refuses a limit, a cursor or a signal that the call only inherits from Object.prototype', () => {
      const h = harness({ answer: page([record(1)], null) })
      Object.assign(Object.prototype, { limit: 1, cursor: 'planted', signal: 'x' })
      try {
        expect(sync(() => h.service.exportEvents(INPUT, MEMBER)).code).toBe('auth.validation')
      } finally {
        for (const k of ['limit', 'cursor', 'signal']) Reflect.deleteProperty(Object.prototype, k)
      }
      expect(h.calls).toEqual([])
    })

    it('answers feature_not_configured at the call when no repository is bound', () => {
      const h = harness({ store: {} })
      expect(sync(() => h.service.exportEvents(INPUT, MEMBER)).code).toBe(
        'auth.feature_not_configured'
      )
    })

    it('exports nothing when the host has no audit hook, or the hook fails on requested', async () => {
      const none = harness({ answer: page([record(1)], null), hook: null })
      expect((await refusal(drain(none.service.exportEvents(INPUT, MEMBER)))).code).toBe(
        'auth.audit_unavailable'
      )
      expect(none.calls).toEqual([])
      const throwing = harness({
        answer: page([record(1)], null),
        hook: {
          onAdminAction: () => {
            throw new Error('down')
          }
        }
      })
      expect((await refusal(drain(throwing.service.exportEvents(INPUT, MEMBER)))).code).toBe(
        'auth.audit_failed'
      )
      expect(throwing.calls).toEqual([])
    })
  })

  describe('over the reference store', () => {
    async function over(
      defects: Parameters<typeof brokenAuthEventAdapter>[0],
      n: number,
      max: number
    ) {
      const { repository } = brokenAuthEventAdapter(defects)
      for (let i = 1; i <= n; i += 1) {
        await repository.append(
          record(i, { at: `2026-12-20T10:00:${String(i).padStart(2, '0')}.000Z` })
        )
      }
      const events = {
        enabled: true,
        storeIp: 'full',
        maxWindowMs: 31 * 86_400_000,
        maxLimit: 2,
        defaultLimit: 50,
        maxExportRows: max,
        timeoutMs: 5000
      } as never
      return new AuthEventsAdminService(
        { events, hmacKey: KEY },
        repository,
        new AdminAuditRunner({ onAdminAction: () => undefined })
      )
    }

    it('returns every row once, newest first, over several pages', async () => {
      const service = await over([], 5, 100)
      const { items, result } = await drain(service.exportEvents(INPUT, MEMBER))
      expect(items.map((v) => v.id)).toEqual(['e5', 'e4', 'e3', 'e2', 'e1'])
      expect(result).toEqual({ rows: 5, truncated: false })
    })

    it('does not truncate a log of exactly the cap, with a store that names a cursor after a full page', async () => {
      const service = await over(['cursorWhenFull'], 4, 4)
      const { result } = await drain(service.exportEvents(INPUT, MEMBER))
      expect(result).toEqual({ rows: 4, truncated: false })
    })

    it('refuses a store that ignores the limit, over more than one page', async () => {
      const service = await over(['ignoresLimit'], 5, 100)
      expect((await refusal(drain(service.exportEvents(INPUT, MEMBER)))).code).toBe(
        'auth.service_unavailable'
      )
    })

    it('refuses a store that answers an empty page with a cursor', async () => {
      const service = await over(['emptyPageCursor'], 0, 100)
      expect((await refusal(drain(service.exportEvents(INPUT, MEMBER)))).code).toBe(
        'auth.service_unavailable'
      )
    })
  })
})
