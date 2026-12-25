/**
 * @fileoverview The lifecycle of an audit export under hostile or abrupt callers: an iterator stopped
 * by `throw()` or `return()`, a signal aborted at each step, a hook that rewrites the actor, a
 * repository that breaks its contract, and the callers and filters the export refuses.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { AdminAuditEvent } from '@bymax-one/nest-auth'

import {
  NOW,
  PLATFORM,
  MEMBER,
  WS,
  codeOf,
  drain,
  rejectedCode,
  rig,
  row
} from './audit-export.rig.spec'

/** More rows than one page, so a walk reads a second page. */
const pages = () => Array.from({ length: 150 }, (_, n) => row(n))

/** A promise settled from outside. */
function deferred<T>() {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const outcomes = (events: AdminAuditEvent[]) => events.map((event) => event.outcome)

describe('the audit export lifecycle', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW })
  })
  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  describe('an iterator stopped from outside', () => {
    // Scenario: the consumer throws into the iterator after a row. Expected: the export closes failed,
    // with the rows that left, and the consumer's own error surfaces.
    it('should close failed and rethrow when the consumer throws into it', async () => {
      const { service, events } = rig({ rows: pages() })
      const iterator = service.exportWorkspaceAudit(WS)
      await iterator.next()
      const stop = new Error('consumer stopped')

      await expect(iterator.throw(stop)).rejects.toBe(stop)

      expect(outcomes(events)).toEqual(['requested', 'failed'])
      expect(events[1]?.details).toMatchObject({ rows: 1, completed: false })
    })

    // Scenario: the consumer throws into an iterator that was never pulled. Expected: nothing was
    // recorded and nothing is.
    it('should record nothing when it is thrown into before the first pull', async () => {
      const { service, events, repository } = rig({ rows: pages() })
      const iterator = service.exportWorkspaceAudit(WS)

      await expect(iterator.throw(new Error('early'))).rejects.toThrow('early')

      expect(events).toEqual([])
      expect(repository['list']).not.toHaveBeenCalled()
    })

    // Scenario: return() is called while a page is still being read. Expected: the row that page was
    // reading is delivered, then the export closes succeeded with completed false, once.
    it('should close once as incomplete when return() arrives during a pending next()', async () => {
      const { service, events, repository } = rig({ rows: pages() })
      const held = deferred<unknown>()
      const first = repository['list']?.getMockImplementation()
      repository['list']?.mockImplementationOnce(async (query: unknown) => {
        await held.promise
        return first?.(query)
      })
      const iterator = service.exportWorkspaceAudit(WS)
      const pending = iterator.next()
      const stopped = iterator.return({ rows: 0, truncated: false })
      await jest.advanceTimersByTimeAsync(0)

      held.resolve(undefined)
      const [row1, end] = await Promise.all([pending, stopped])

      expect(row1.done).toBe(false)
      expect(end.done).toBe(true)
      expect(outcomes(events)).toEqual(['requested', 'succeeded'])
      expect(events[1]?.details).toMatchObject({ rows: 1, completed: false })
    })
  })

  describe('the stop signal', () => {
    // Scenario: the signal is aborted while the opening audit event is still being written. Expected:
    // no page is read and the export closes failed with the abort reason.
    it('should read no page when the signal aborts during the opening event', async () => {
      const gate = deferred<void>()
      const events: AdminAuditEvent[] = []
      const { service, repository } = rig({
        rows: pages(),
        hook: async (event: AdminAuditEvent) => {
          events.push(event)
          if (event.outcome === 'requested') await gate.promise
        }
      })
      const controller = new AbortController()
      const pending = service.exportWorkspaceAudit({ ...WS, signal: controller.signal }).next()
      await jest.advanceTimersByTimeAsync(0)

      controller.abort(new Error('caller left'))
      gate.resolve()

      await expect(pending).rejects.toThrow('caller left')
      expect(repository['list']).not.toHaveBeenCalled()
      expect(outcomes(events)).toEqual(['requested', 'failed'])
    })

    // Scenario: the signal is aborted between two rows of a page already read. Expected: no further
    // row of that page is yielded, and the export closes failed with the rows that left.
    it('should yield no further row of a page read before the abort', async () => {
      const { service, events, repository } = rig({ rows: pages() })
      const controller = new AbortController()
      const iterator = service.exportWorkspaceAudit({ ...WS, signal: controller.signal })
      await iterator.next()

      controller.abort(new Error('caller left'))

      await expect(iterator.next()).rejects.toThrow('caller left')
      expect(repository['list']).toHaveBeenCalledTimes(1)
      expect(outcomes(events)).toEqual(['requested', 'failed'])
      expect(events[1]?.details).toMatchObject({ rows: 1, completed: false })
    })
  })

  describe('the caller', () => {
    // Scenario: a hook rewrites the actor it was handed. Expected: every later page authorizes the
    // account the call named.
    it('should authorize every page for the actor the call named', async () => {
      const { service, assert } = rig({
        rows: pages(),
        hook: (event: AdminAuditEvent) => {
          Reflect.set(event.actor, 'id', 'someone-else')
          return Promise.resolve()
        }
      })

      await drain(service.exportWorkspaceAudit(WS))

      const named = assert.mock.calls.map(([who]: [{ actorUserId: string }]) => who.actorUserId)
      expect(named).toEqual(['u-admin', 'u-admin', 'u-admin'])
    })

    // Scenario: the system caller on the two methods that declare no system caller. Expected: refused
    // as forbidden before anything is recorded.
    it.each([
      [
        'exportTenantAudit',
        (s: ReturnType<typeof rig>['service']) =>
          s.exportTenantAudit({ tenantId: 't1', actor: { system: true, name: 'job' } })
      ],
      [
        'exportPlatformAudit',
        (s: ReturnType<typeof rig>['service']) =>
          s.exportPlatformAudit({ actor: { system: true, name: 'job' } })
      ]
    ])('should refuse a system actor on %s', async (_name, call) => {
      const { service, events } = rig({ rows: pages() })

      expect(await codeOf(() => call(service))).toBe(AUTH_ERROR_CODES.FORBIDDEN)
      expect(events).toEqual([])
    })
  })

  describe('what the repository returns', () => {
    // Scenario: the tenant read itself returns a row of another tenant. Expected: the row is dropped.
    it('should drop a foreign row the tenant read returned', async () => {
      const { service, repository } = rig({ rows: [row(1), row(2)] })
      repository['listForTenant']?.mockResolvedValueOnce({
        items: [
          { ...row(1, { tenantId: 't2' }), workspaceName: 'Foreign' },
          { ...row(2), workspaceName: 'Acme' }
        ],
        nextCursor: null
      })

      const { rows } = await drain(service.exportTenantAudit({ tenantId: 't1', actor: MEMBER }))

      expect(rows.map((r) => r.id)).toEqual(['e00002'])
    })

    // Scenario: the repository answers the cursor it was just given. Expected: the export fails
    // instead of repeating the page up to the cap, and closes failed.
    it('should fail when the next cursor is the cursor just used', async () => {
      const { service, events, repository } = rig({ rows: pages(), max: 1000 })
      repository['list']?.mockImplementation(() =>
        Promise.resolve({ items: [row(1)], nextCursor: 'stuck' })
      )

      const run = drain(service.exportWorkspaceAudit(WS))

      expect(await rejectedCode(run)).toBe(AUTH_ERROR_CODES.INTERNAL)
      expect(repository['list']).toHaveBeenCalledTimes(2)
      expect(outcomes(events)).toEqual(['requested', 'failed'])
    })

    // Scenario: a filter names a type no trail has. Expected: refused at the first page, after
    // `requested`, and the export closes failed without reading the repository.
    it('should refuse an unknown type at the first page and close failed', async () => {
      const { service, events, repository } = rig({ rows: pages() })

      const code = await codeOf(() =>
        service.exportTenantAudit({ tenantId: 't1', actor: PLATFORM, types: ['not.a.type'] })
      )

      expect(code).toBe(AUTH_ERROR_CODES.VALIDATION)
      expect(outcomes(events)).toEqual(['requested', 'failed'])
      expect(repository['listForTenant']).not.toHaveBeenCalled()
    })
  })
})
