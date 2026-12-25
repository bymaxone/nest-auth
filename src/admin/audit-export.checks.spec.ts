/**
 * @fileoverview Tests for `AuthAuditExportService`: the window resolved at the call, the caller
 * authorized before every page, what a failed export records and a filter the input only inherits.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { StoredWorkspaceAuditEvent } from '@bymax-one/nest-auth'

import { idOf, readExport } from './audit-export-input'
import { AUDIT_EXPORT_PAGE_TIMEOUT_MS } from './audit-export.service'
import {
  MEMBER,
  NOW,
  SECRET_ADDRESS,
  WS,
  codeOf,
  drain,
  rejectedCode,
  rig,
  row,
  thrownCode
} from './audit-export.rig.spec'
import type { Query } from './audit-export.rig.spec'

describe('AuthAuditExportService checks', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW })
  })
  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  describe('the window at the call', () => {
    /** The refusal a call makes at once, as its code and field details. */
    function refusal(input: unknown): { code: string; details: unknown } {
      const { service, repository, events } = rig({ rows: [row(1)] })
      try {
        service.exportWorkspaceAudit(input as never)
      } catch (error) {
        expect(repository['list']).not.toHaveBeenCalled()
        expect(events).toEqual([])
        if (error instanceof AuthException) {
          const body = error.getResponse() as { error: { code: string; details: unknown } }
          return { code: body.error.code, details: body.error.details }
        }
        throw error
      }
      throw new Error('expected a refusal')
    }

    it.each([
      ['an unreadable end alone', { to: 'garbage' }, 'to'],
      ['the earliest end alone', { to: '-271821-04-20T00:00:00.000Z' }, 'from'],
      ['a day the month lacks', { to: '2026-02-30T00:00:00.000Z' }, 'to'],
      [
        'a start after the end',
        { from: '2026-12-10T00:00:00Z', to: '2026-12-01T00:00:00Z' },
        'from'
      ],
      [
        'a window over 90 days',
        { from: '2026-01-01T00:00:00Z', to: '2026-12-01T00:00:00Z' },
        'from'
      ]
    ])('should refuse %s with a validation error naming the field', (_name, window, field) => {
      const { code, details } = refusal({ ...WS, ...window })

      expect(code).toBe(AUTH_ERROR_CODES.VALIDATION)
      expect(details).toEqual([{ field, message: expect.any(String) }])
    })

    it('should never put caller text in the event, and refuse it before any event', () => {
      const { service, events } = rig({ rows: [row(1)] })

      expect(
        thrownCode(() =>
          service.exportWorkspaceAudit({ ...WS, to: '2026-01-01 (jane@example.com)' })
        )
      ).toBe(AUTH_ERROR_CODES.VALIDATION)
      expect(JSON.stringify(events)).not.toContain('jane@example.com')
    })

    it('should record and read the canonical instants, not the caller spelling', async () => {
      const { service, events, repository } = rig({
        rows: Array.from({ length: 150 }, (_, n) => row(n))
      })

      await drain(
        service.exportWorkspaceAudit({
          ...WS,
          from: '2026-12-22T13:00:00+02:00',
          to: '2026-12-22T12:00:00.000000Z'
        })
      )

      expect(events[0]?.details).toMatchObject({
        from: '2026-12-22T11:00:00.000Z',
        to: '2026-12-22T12:00:00.000Z'
      })
      const reads = repository['list']?.mock.calls.map(([q]: [Query]) => [q.from, q.to])
      expect(reads).toEqual([
        ['2026-12-22T11:00:00.000Z', '2026-12-22T12:00:00.000Z'],
        ['2026-12-22T11:00:00.000Z', '2026-12-22T12:00:00.000Z']
      ])
    })
  })

  describe('authorization on every page', () => {
    const pages = (): StoredWorkspaceAuditEvent[] => Array.from({ length: 250 }, (_, n) => row(n))

    it('should authorize before the first row and before every page', async () => {
      const { service, assert } = rig({ rows: pages() })

      await drain(service.exportWorkspaceAudit(WS))

      expect(assert).toHaveBeenCalledTimes(4)
    })

    it('should end the walk and close failed when the member is removed after page 1', async () => {
      const { service, assert, events, repository } = rig({ rows: pages() })
      const iterator = service.exportWorkspaceAudit(WS)
      for (let n = 0; n < 100; n += 1) await iterator.next()
      assert.mockRejectedValue(new AuthException(AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND))

      expect(await rejectedCode(iterator.next())).toBe(AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND)

      expect(repository['list']).toHaveBeenCalledTimes(1)
      expect(events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
      expect(events[1]?.details).toMatchObject({ rows: 100, truncated: false, completed: false })
    })

    it('should mask addresses on page 2 for a member who loses manageMembers after page 1', async () => {
      const rows = [
        ...Array.from({ length: 100 }, (_, n) => row(n)),
        row(100, { type: 'member.invited', email: SECRET_ADDRESS, role: 'viewer' })
      ]
      const { service, assert } = rig({ rows })
      const iterator = service.exportWorkspaceAudit(WS)
      for (let n = 0; n < 100; n += 1) await iterator.next()
      assert.mockResolvedValue({
        tenantId: 't1',
        workspaceId: 'w1',
        userId: 'u-admin',
        role: 'viewer'
      })

      const last = await iterator.next()

      expect(last.value).toMatchObject({ id: 'e00100', email: null })
    })

    it('should end an authorization that never answers with service_unavailable', async () => {
      const { service, assert, events, repository } = rig({ rows: pages() })
      const iterator = service.exportWorkspaceAudit(WS)
      for (let n = 0; n < 100; n += 1) await iterator.next()
      assert.mockImplementation(() => new Promise(() => undefined))
      const pending = iterator.next().then(
        () => 'ok',
        (error: unknown) => (error as AuthException).getResponse()
      )

      await jest.advanceTimersByTimeAsync(AUDIT_EXPORT_PAGE_TIMEOUT_MS + 1)

      expect(await pending).toMatchObject({ error: { code: AUTH_ERROR_CODES.SERVICE_UNAVAILABLE } })
      expect(repository['list']).toHaveBeenCalledTimes(1)
      expect(events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
    })

    it('should end a first authorization that never answers before anything is recorded', async () => {
      const { service, assert, events } = rig({ rows: pages() })
      assert.mockImplementation(() => new Promise(() => undefined))
      const pending = codeOf(() => service.exportWorkspaceAudit(WS))

      await jest.advanceTimersByTimeAsync(AUDIT_EXPORT_PAGE_TIMEOUT_MS + 1)

      expect(await pending).toBe(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
      expect(events).toEqual([])
    })
  })

  describe('what a failed export records', () => {
    it('should carry the rows that left before the error', async () => {
      const { service, events, repository } = rig({
        rows: Array.from({ length: 150 }, (_, n) => row(n))
      })
      const first = repository['list']?.getMockImplementation()
      repository['list']?.mockImplementationOnce((q: Query) => first?.(q))
      repository['list']?.mockRejectedValueOnce(new Error('page 2 failed'))

      await expect(drain(service.exportWorkspaceAudit(WS))).rejects.toThrow('page 2 failed')

      expect(events[1]).toMatchObject({
        outcome: 'failed',
        details: { rows: 100, truncated: false, completed: false }
      })
    })
  })

  describe('a filter the input only inherits', () => {
    class Inheriting {
      constructor() {
        Object.assign(this, WS)
      }
      get types(): string[] {
        return ['member.removed']
      }
    }

    it.each([
      ['a prototype value', Object.assign(Object.create({ types: ['member.removed'] }), WS)],
      ['a prototype getter', new Inheriting()],
      [
        'an inherited id',
        Object.assign(Object.create({ workspaceId: 'w1' }), { tenantId: 't1', actor: MEMBER })
      ]
    ])('should refuse %s instead of dropping it', (_name, input) => {
      const { service, repository } = rig({ rows: [row(1)] })

      expect(thrownCode(() => service.exportWorkspaceAudit(input as never))).toBe(
        AUTH_ERROR_CODES.VALIDATION
      )
      expect(repository['list']).not.toHaveBeenCalled()
    })

    it('should accept an own name set to undefined', async () => {
      const { service } = rig({ rows: [row(1)] })

      const { result } = await drain(
        service.exportWorkspaceAudit({ ...WS, types: undefined } as never)
      )

      expect(result.rows).toBe(1)
    })

    it('should not name types in the event when the list is empty', async () => {
      const { service, events } = rig({ rows: [row(1)] })

      await drain(service.exportWorkspaceAudit({ ...WS, types: [], actorUserId: 'a' }))

      expect(events[0]?.details).toMatchObject({ filters: 'actorUserId' })
    })
  })

  describe('the ids of the scope', () => {
    it('should answer an id the read asked for', () => {
      const read = readExport({ actor: {}, tenantId: 't1', workspaceId: 'w1' }, [
        'tenantId',
        'workspaceId'
      ])

      expect([idOf(read, 'tenantId'), idOf(read, 'workspaceId')]).toEqual(['t1', 'w1'])
    })

    it('should refuse a name the read did not ask for', () => {
      const read = readExport({ actor: {}, tenantId: 't1' }, ['tenantId'])

      expect(thrownCode(() => idOf(read, 'workspaceId'))).toBe(AUTH_ERROR_CODES.VALIDATION)
    })
  })
})
