/**
 * @fileoverview Tests for `AuthAuditExportService`: the closed window, the cap, the audit trail of an
 * export, the caller's checks, the stop signal and the page bound.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { StoredWorkspaceAuditEvent } from '@bymax-one/nest-auth'

import { AdminAuditRunner } from './admin-audit-runner'
import {
  AUDIT_EXPORT_PAGE_TIMEOUT_MS,
  AuthAuditExportService,
  WORKSPACE_AUDIT_EXPORT_ACTION
} from './audit-export.service'
import {
  MEMBER,
  NOW,
  PLATFORM,
  SECRET_ADDRESS,
  WS,
  codeOf,
  drain,
  rig,
  row,
  store,
  thrownCode
} from './audit-export.rig.spec'
import type { Query } from './audit-export.rig.spec'

describe('AuthAuditExportService', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW })
  })
  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  describe('the walk', () => {
    it('should yield every row newest first across pages and return the count', async () => {
      const rows = Array.from({ length: 250 }, (_, n) => row(n))
      const { service, repository } = rig({ rows })

      const { rows: out, result } = await drain(service.exportWorkspaceAudit(WS))

      expect(out.map((r) => r.id)).toEqual(rows.map((r) => r.id))
      expect(result).toEqual({ rows: 250, truncated: false })
      expect(repository['list']).toHaveBeenCalledTimes(3)
    })

    it('should pass the same resolved window on every page', async () => {
      const { service, repository } = rig({ rows: Array.from({ length: 150 }, (_, n) => row(n)) })

      await drain(service.exportWorkspaceAudit(WS))

      const windows = repository['list']?.mock.calls.map(([q]: [Query]) => [q.from, q.to])
      expect(windows).toEqual([
        ['2026-11-22T12:00:00.000Z', '2026-12-22T12:00:00.000Z'],
        ['2026-11-22T12:00:00.000Z', '2026-12-22T12:00:00.000Z']
      ])
    })

    it('should not show rows written while the walk runs, and skip or repeat none', async () => {
      const rows = Array.from({ length: 150 }, (_, n) => row(n))
      const { service, repository } = rig({ rows })
      const iterator = service.exportWorkspaceAudit(WS)

      const first = await iterator.next()
      jest.setSystemTime(new Date(NOW.getTime() + 5000))
      rows.push(row(900, { at: new Date(NOW.getTime() + 1000).toISOString() }))
      const rest = await drain(iterator)

      const ids = [first.value as { id: string }, ...rest.rows].map((r) => r.id)
      expect(ids).toHaveLength(150)
      expect(new Set(ids).size).toBe(150)
      expect(repository['list']).toHaveBeenCalledTimes(2)
    })

    it('should keep rows that share an instant apart by id', async () => {
      const same = '2026-12-20T00:00:00.000Z'
      const rows = Array.from({ length: 205 }, (_, n) => row(n, { at: same }))
      const { service } = rig({ rows })

      const { rows: out } = await drain(service.exportWorkspaceAudit(WS))

      expect(new Set(out.map((r) => r.id)).size).toBe(205)
    })

    it('should keep rows of two tenants that share an instant and an id apart', async () => {
      const at = '2026-12-20T00:00:00.000Z'
      const rows = [row(1, { at, tenantId: 't1' }), row(1, { at, tenantId: 't2' })]
      const { service } = rig({ rows })

      const { rows: out } = await drain(service.exportPlatformAudit({ actor: PLATFORM }))

      expect(out.map((r) => r.tenantId).sort()).toEqual(['t1', 't2'])
    })

    it('should return an empty window with no rows and not truncated', async () => {
      const { service, events } = rig()

      const { rows, result } = await drain(service.exportWorkspaceAudit(WS))

      expect(rows).toEqual([])
      expect(result).toEqual({ rows: 0, truncated: false })
      expect(events.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
    })
  })

  describe('the cap', () => {
    it('should refuse an export when the host set no workspaces group', async () => {
      const { trail } = rig()
      const bare = new AuthAuditExportService(
        new AdminAuditRunner({ onAdminAction: () => undefined }),
        {},
        trail
      )

      const code = AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
      expect(await codeOf(() => bare.exportTenantAudit({ actor: PLATFORM, tenantId: 't1' }))).toBe(
        code
      )
      expect(await codeOf(() => bare.exportPlatformAudit({ actor: PLATFORM }))).toBe(code)
      expect(await codeOf(() => bare.exportWorkspaceAudit(WS))).toBe(code)
    })

    it('should stop at maxExportRows and say it was cut short', async () => {
      const { service, repository } = rig({
        rows: Array.from({ length: 12 }, (_, n) => row(n)),
        max: 5
      })

      const { rows, result } = await drain(service.exportWorkspaceAudit(WS))

      expect(rows).toHaveLength(5)
      expect(result).toEqual({ rows: 5, truncated: true })
      expect(repository['list']?.mock.calls[0]?.[0].limit).toBe(6)
    })

    it('should ask each page for the rows the cap still allows, and one more', async () => {
      const { service, repository } = rig({
        rows: Array.from({ length: 250 }, (_, n) => row(n)),
        max: 150
      })

      await drain(service.exportWorkspaceAudit(WS))

      expect(repository['list']?.mock.calls.map(([q]: [Query]) => q.limit)).toEqual([100, 51])
    })

    it('should not report truncation when the rows equal the cap', async () => {
      const { service } = rig({ rows: Array.from({ length: 5 }, (_, n) => row(n)), max: 5 })

      const { result } = await drain(service.exportWorkspaceAudit(WS))

      expect(result).toEqual({ rows: 5, truncated: false })
    })

    it('should report truncation for one row past a cap that fills a page', async () => {
      const { service } = rig({ rows: Array.from({ length: 101 }, (_, n) => row(n)), max: 100 })

      const { rows, result } = await drain(service.exportWorkspaceAudit(WS))

      expect(rows).toHaveLength(100)
      expect(result).toEqual({ rows: 100, truncated: true })
    })

    it('should end quietly when the repository reports more but the page kept no row', async () => {
      const { service, repository } = rig({ rows: [row(1, { workspaceId: 'other' })] })
      repository['list']?.mockResolvedValueOnce({
        items: [row(1, { workspaceId: 'other' })],
        nextCursor: 'more'
      })

      const { rows, result } = await drain(service.exportWorkspaceAudit(WS))

      expect(rows).toEqual([])
      expect(result).toEqual({ rows: 0, truncated: false })
    })
  })

  describe('the audit trail', () => {
    it('should record requested before the first row and a closing event after the last', async () => {
      const { service, events, repository } = rig({ rows: [row(1)] })
      const iterator = service.exportWorkspaceAudit({ ...WS, types: ['member.removed'] })
      expect(events).toEqual([])
      expect(repository['list']).not.toHaveBeenCalled()

      await iterator.next()
      expect(events.map((e) => e.outcome)).toEqual(['requested'])
      await iterator.next()

      expect(events.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
      expect(events[0]).toMatchObject({
        action: WORKSPACE_AUDIT_EXPORT_ACTION,
        actor: { id: 'u-admin', plane: 'dashboard', tenantId: 't1' },
        target: { type: 'workspace_audit', id: 'w1', tenantId: 't1' },
        details: {
          from: '2026-11-22T12:00:00.000Z',
          to: '2026-12-22T12:00:00.000Z',
          filters: 'types',
          maxRows: 10_000
        }
      })
      expect(events[1]?.details).toMatchObject({ rows: 1, truncated: false, completed: true })
    })

    it('should close as succeeded and not completed when the consumer stops early', async () => {
      const { service, events } = rig({ rows: Array.from({ length: 5 }, (_, n) => row(n)) })
      const iterator = service.exportWorkspaceAudit(WS)

      await iterator.next()
      await iterator.return({ rows: 0, truncated: false })

      expect(events.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
      expect(events[1]?.details).toMatchObject({ rows: 1, completed: false })
    })

    it('should close as succeeded and not completed when the consumer throws', async () => {
      const { service, events } = rig({ rows: [row(1), row(2)] })

      await expect(
        (async () => {
          for await (const _ of service.exportWorkspaceAudit(WS)) throw new Error('consumer')
        })()
      ).rejects.toThrow('consumer')

      expect(events[1]).toMatchObject({ outcome: 'succeeded', details: { completed: false } })
    })

    it('should close as failed when a page throws, and rethrow', async () => {
      const { service, events, repository } = rig({
        rows: Array.from({ length: 150 }, (_, n) => row(n))
      })
      repository['list']?.mockImplementationOnce((q: Query) =>
        (store(Array.from({ length: 150 }, (_, n) => row(n))) as Record<string, jest.Mock>)[
          'list'
        ]?.(q)
      )
      repository['list']?.mockRejectedValueOnce(new Error('page 2 failed'))
      const iterator = service.exportWorkspaceAudit(WS)

      await expect(drain(iterator)).rejects.toThrow('page 2 failed')

      expect(events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
    })

    it('should yield no row when the hook refuses requested', async () => {
      const { service, repository } = rig({
        rows: [row(1)],
        hook: () => {
          throw new Error('no')
        }
      })

      expect(await codeOf(() => service.exportWorkspaceAudit(WS))).toBe(
        AUTH_ERROR_CODES.AUDIT_FAILED
      )
      expect(repository['list']).not.toHaveBeenCalled()
    })

    it('should refuse with audit_unavailable when no hook is bound', async () => {
      const { service, repository } = rig({ rows: [row(1)], hook: null })

      expect(await codeOf(() => service.exportWorkspaceAudit(WS))).toBe(
        AUTH_ERROR_CODES.AUDIT_UNAVAILABLE
      )
      expect(repository['list']).not.toHaveBeenCalled()
    })

    it('should refuse with audit_failed when the hook does not answer in time', async () => {
      const { service } = rig({ rows: [row(1)], hook: () => new Promise<void>(() => undefined) })
      const pending = codeOf(() => service.exportWorkspaceAudit(WS))

      await jest.advanceTimersByTimeAsync(5001)

      expect(await pending).toBe(AUTH_ERROR_CODES.AUDIT_FAILED)
    })

    it('should let a failing closing event change nothing', async () => {
      let calls = 0
      const { service } = rig({
        rows: [row(1)],
        hook: () => {
          calls += 1
          if (calls > 1) throw new Error('closing failed')
        }
      })

      const { result } = await drain(service.exportWorkspaceAudit(WS))

      expect(result).toEqual({ rows: 1, truncated: false })
    })

    it('should keep row content, addresses and filter values out of every event', async () => {
      const rows = [
        row(1, { type: 'member.invited', email: SECRET_ADDRESS, role: 'viewer' }),
        row(2)
      ]
      const { service, events } = rig({ rows })

      await drain(service.exportWorkspaceAudit({ ...WS, subjectUserId: 'secret-subject' }))

      const text = JSON.stringify(events)
      expect(text).not.toContain(SECRET_ADDRESS)
      expect(text).not.toContain('Name a')
      expect(text).not.toContain('secret-subject')
      expect(events[0]?.details).toMatchObject({ filters: 'subjectUserId' })
    })

    it('should record the stop as failed when aborted', async () => {
      const { service, events } = rig({ rows: Array.from({ length: 150 }, (_, n) => row(n)) })
      const controller = new AbortController()
      const iterator = service.exportWorkspaceAudit({ ...WS, signal: controller.signal })

      await iterator.next()
      controller.abort()

      await expect(drain(iterator)).rejects.toBeDefined()
      expect(events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
    })
  })

  describe('the caller', () => {
    it('should check the actor uncached with viewAudit and let a pending workspace through', async () => {
      const { service, assert } = rig({ rows: [row(1)] })

      await drain(service.exportWorkspaceAudit(WS))

      expect(assert).toHaveBeenCalledWith(
        { tenantId: 't1', workspaceId: 'w1', actorUserId: 'u-admin' },
        ['owner'],
        { allowPending: true }
      )
    })

    it.each([
      ['not a member', AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND],
      ['without viewAudit', AUTH_ERROR_CODES.INSUFFICIENT_WORKSPACE_ROLE],
      ['banned', AUTH_ERROR_CODES.ACCOUNT_BANNED]
    ])(
      'should refuse a caller who is %s before anything is recorded or read',
      async (_name, code) => {
        const { service, assert, events, repository } = rig({ rows: [row(1)] })
        assert.mockRejectedValue(new AuthException(code))

        expect(await codeOf(() => service.exportWorkspaceAudit(WS))).toBe(code)
        expect(events).toEqual([])
        expect(repository['list']).not.toHaveBeenCalled()
      }
    )

    it('should read each page as the role the check answered for that page', async () => {
      const rows = Array.from({ length: 150 }, (_, n) =>
        row(n, { type: 'member.invited', email: SECRET_ADDRESS, role: 'viewer' })
      )
      const { service, assert } = rig({ rows })
      const member = { tenantId: 't1', workspaceId: 'w1', userId: 'u-admin' }
      assert
        .mockResolvedValueOnce({ ...member, role: 'owner' })
        .mockResolvedValueOnce({ ...member, role: 'owner' })
        .mockResolvedValueOnce({ ...member, role: 'viewer' })

      const { rows: out } = await drain(service.exportWorkspaceAudit(WS))

      expect(out).toHaveLength(150)
      expect(out.slice(0, 100).every((r) => r.email === SECRET_ADDRESS)).toBe(true)
      expect(out.slice(100).every((r) => r.email === null)).toBe(true)
    })

    it('should stop and close as failed when access is revoked between two pages', async () => {
      const rows = Array.from({ length: 150 }, (_, n) => row(n))
      const { service, assert, events, repository } = rig({ rows })
      const member = { tenantId: 't1', workspaceId: 'w1', userId: 'u-admin', role: 'owner' }
      assert
        .mockResolvedValueOnce(member)
        .mockResolvedValueOnce(member)
        .mockRejectedValueOnce(new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_WORKSPACE_ROLE))
      const iterator = service.exportWorkspaceAudit(WS)

      await expect(drain(iterator)).rejects.toMatchObject({
        response: { error: { code: AUTH_ERROR_CODES.INSUFFICIENT_WORKSPACE_ROLE } }
      })

      expect(repository['list']).toHaveBeenCalledTimes(1)
      expect(events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
    })

    it('should mask invited addresses for a member who may not manage members', async () => {
      const rows = [row(1, { type: 'member.invited', email: SECRET_ADDRESS, role: 'viewer' })]
      const masked = rig({ rows, member: { role: 'viewer' } })
      const open = rig({ rows, member: { role: 'owner' } })

      const a = await drain(masked.service.exportWorkspaceAudit(WS))
      const b = await drain(open.service.exportWorkspaceAudit(WS))

      expect(a.rows[0]?.email).toBeNull()
      expect(b.rows[0]?.email).toBe(SECRET_ADDRESS)
    })

    it.each([
      ['a platform actor', PLATFORM],
      ['a system actor', { system: true as const, name: 'job' }],
      ['an actor of another tenant', { ...MEMBER, tenantId: 't2' }]
    ])('should refuse %s on the workspace method', (_name, actor) => {
      const { service } = rig({ rows: [row(1)] })

      expect(thrownCode(() => service.exportWorkspaceAudit({ ...WS, actor }))).toBe(
        AUTH_ERROR_CODES.FORBIDDEN
      )
    })

    it('should drop rows of another workspace', async () => {
      const { service } = rig({ rows: [row(1), row(2, { workspaceId: 'w2' })] })

      const { rows } = await drain(service.exportWorkspaceAudit(WS))

      expect(rows).toHaveLength(1)
    })

    it('should scope the tenant method to the tenant of a dashboard actor', async () => {
      const { service } = rig({ rows: [row(1), row(2, { tenantId: 't2' })] })

      const { rows } = await drain(service.exportTenantAudit({ tenantId: 't1', actor: MEMBER }))

      expect(rows.map((r) => r.workspaceName)).toEqual(['Acme'])
      expect(thrownCode(() => service.exportTenantAudit({ tenantId: 't2', actor: MEMBER }))).toBe(
        AUTH_ERROR_CODES.FORBIDDEN
      )
    })

    it('should let a platform actor name any tenant and export every tenant', async () => {
      const { service } = rig({ rows: [row(1), row(2, { tenantId: 't2' })] })

      const one = await drain(service.exportTenantAudit({ tenantId: 't2', actor: PLATFORM }))
      const all = await drain(service.exportPlatformAudit({ actor: PLATFORM }))

      expect(one.rows).toHaveLength(1)
      expect(all.rows).toHaveLength(2)
    })

    it('should refuse the platform method for a dashboard actor as forbidden', async () => {
      const { service, events } = rig({ rows: [row(1)] })

      expect(await codeOf(() => service.exportPlatformAudit({ actor: MEMBER }))).toBe(
        AUTH_ERROR_CODES.FORBIDDEN
      )
      expect(events).toEqual([])
    })

    it('should be unavailable without the repository reads it needs', () => {
      const bare = rig({ tenantPort: false })
      const none = rig({ noAudit: true })
      const noAccess = rig({ noAccess: true })

      const codes = [
        thrownCode(() => bare.service.exportTenantAudit({ tenantId: 't1', actor: MEMBER })),
        thrownCode(() => bare.service.exportPlatformAudit({ actor: PLATFORM })),
        thrownCode(() => none.service.exportWorkspaceAudit(WS)),
        thrownCode(() => noAccess.service.exportWorkspaceAudit(WS))
      ]

      expect(codes).toEqual(Array(4).fill(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED))
    })
  })

  describe('the call', () => {
    it.each([
      ['an unknown name', { ...WS, limit: 5 }],
      ['a misspelt filter', { ...WS, actorUserID: 'x' }],
      ['a cursor', { ...WS, cursor: 'x' }],
      ['a symbol key', { ...WS, [Symbol('s')]: 1 }],
      [
        'a getter',
        Object.defineProperty({ ...WS }, 'from', {
          get: () => '2026-01-01T00:00:00.000Z',
          enumerable: true
        })
      ],
      ['types that are not a list', { ...WS, types: 'member.removed' }],
      ['a type that is not text', { ...WS, types: [1] }],
      ['a blank filter', { ...WS, actorUserId: '' }],
      ['a signal that is not one', { ...WS, signal: {} }],
      ['an unreadable window', { ...WS, from: 'yesterday' }],
      ['no workspace', { tenantId: 't1', actor: MEMBER }],
      ['no object', null]
    ])('should refuse %s with a validation error', (_name, input) => {
      const { service } = rig({ rows: [row(1)] })

      expect(thrownCode(() => service.exportWorkspaceAudit(input as never))).toBe(
        AUTH_ERROR_CODES.VALIDATION
      )
    })

    it('should read each name once and feed the same copies to the read and the event', async () => {
      const reads: string[] = []
      const types = ['member.removed']
      const input = new Proxy(
        { ...WS, types, actorUserId: 'who' },
        {
          getOwnPropertyDescriptor(target, key) {
            reads.push(String(key))
            return Reflect.getOwnPropertyDescriptor(target, key)
          }
        }
      )
      const { service, repository, events } = rig({ rows: [row(1)] })

      const iterator = service.exportWorkspaceAudit(input)
      types.push('workspace.deleted')
      await drain(iterator)

      const counts = (['tenantId', 'workspaceId', 'actor', 'types', 'actorUserId'] as const).map(
        (name) => reads.filter((k) => k === name).length
      )
      expect(counts).toEqual([1, 1, 1, 1, 1])
      expect(repository['list']?.mock.calls[0]?.[0].types).toEqual(['member.removed'])
      expect(events[0]?.details).toMatchObject({ filters: 'types,actorUserId' })
    })

    it('should pass the filters through to the read', async () => {
      const { service, repository } = rig({ rows: [row(1)] })

      await drain(
        service.exportWorkspaceAudit({
          ...WS,
          from: '2026-12-01T00:00:00.000Z',
          to: '2026-12-10T00:00:00.000Z',
          types: ['member.removed'],
          actorUserId: 'a',
          subjectUserId: 'b'
        })
      )

      expect(repository['list']?.mock.calls[0]?.[0]).toMatchObject({
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-10T00:00:00.000Z',
        types: ['member.removed'],
        actorUserId: 'a',
        subjectUserId: 'b'
      })
    })
  })

  describe('what each method records and reads', () => {
    it('should name the action and the scope of every export in its events', async () => {
      const w = rig({ rows: [row(1)] })
      const t = rig({ rows: [row(1)] })
      const p = rig({ rows: [row(1)] })

      await drain(w.service.exportWorkspaceAudit(WS))
      await drain(t.service.exportTenantAudit({ tenantId: 't1', actor: MEMBER }))
      await drain(p.service.exportPlatformAudit({ actor: PLATFORM }))

      expect(w.events[0]).toMatchObject({
        action: 'auth.workspace_audit.exported',
        target: { type: 'workspace_audit', id: 'w1', tenantId: 't1' }
      })
      expect(t.events[0]).toMatchObject({
        action: 'auth.workspace_audit.exported',
        target: { type: 'workspace_audit', tenantId: 't1' }
      })
      expect(t.events[0]?.target).not.toHaveProperty('id')
      expect(p.events[0]).toMatchObject({
        action: 'auth.workspace_audit.exported',
        target: { type: 'workspace_audit' }
      })
      expect(p.events[0]?.target).toEqual({ type: 'workspace_audit' })
    })

    it('should read the trail as the member the check answered', async () => {
      const { service, trail } = rig({ rows: [row(1)] })
      const list = jest.spyOn(trail, 'list')

      await drain(service.exportWorkspaceAudit(WS))

      expect(list.mock.calls[0]?.slice(0, 2)).toEqual([
        { tenantId: 't1', workspaceId: 'w1' },
        { userId: 'u-admin', role: 'owner' }
      ])
    })

    it('should send each method only the names it was given, plus the window and the page', async () => {
      const w = rig({ rows: [row(1)] })
      const t = rig({ rows: [row(1)] })
      const p = rig({ rows: [row(1)] })
      const listWorkspace = jest.spyOn(w.trail, 'list')
      const listTenant = jest.spyOn(t.trail, 'listForTenant')
      const listAll = jest.spyOn(p.trail, 'listAcrossTenants')

      await drain(w.service.exportWorkspaceAudit(WS))
      await drain(t.service.exportTenantAudit({ tenantId: 't1', actor: MEMBER }))
      await drain(p.service.exportPlatformAudit({ actor: PLATFORM }))

      expect(Object.keys(listWorkspace.mock.calls[0]?.[2] ?? {}).sort()).toEqual([
        'from',
        'limit',
        'to'
      ])
      expect(Object.keys(listTenant.mock.calls[0]?.[0] ?? {}).sort()).toEqual([
        'from',
        'limit',
        'tenantId',
        'to'
      ])
      expect(Object.keys(listAll.mock.calls[0]?.[0] ?? {}).sort()).toEqual(['from', 'limit', 'to'])
    })

    it('should send the platform read its window and every filter it was given', async () => {
      const { service, trail } = rig({ rows: [row(1)] })
      const listAll = jest.spyOn(trail, 'listAcrossTenants')

      await drain(
        service.exportPlatformAudit({
          actor: PLATFORM,
          from: '2026-12-01T00:00:00.000Z',
          to: '2026-12-10T00:00:00.000Z',
          types: ['member.removed'],
          actorUserId: 'a',
          subjectUserId: 'b'
        })
      )

      expect(listAll.mock.calls[0]?.[0]).toEqual({
        from: '2026-12-01T00:00:00.000Z',
        to: '2026-12-10T00:00:00.000Z',
        types: ['member.removed'],
        actorUserId: 'a',
        subjectUserId: 'b',
        limit: 100
      })
    })
  })

  describe('the stop signal and the page bound', () => {
    it('should stop before a page when the signal is already aborted', async () => {
      const { service, repository } = rig({ rows: [row(1)] })
      const controller = new AbortController()
      controller.abort(new Error('stop'))

      await expect(
        service.exportWorkspaceAudit({ ...WS, signal: controller.signal }).next()
      ).rejects.toThrow('stop')
      expect(repository['list']).not.toHaveBeenCalled()
    })

    it('should stop waiting for a page in flight when the signal aborts', async () => {
      const { service, repository } = rig({ rows: [row(1)] })
      repository['list']?.mockImplementation(() => new Promise(() => undefined))
      const controller = new AbortController()
      const pending = service.exportWorkspaceAudit({ ...WS, signal: controller.signal }).next()

      await jest.advanceTimersByTimeAsync(10)
      controller.abort(new Error('stop'))

      await expect(pending).rejects.toThrow('stop')
    })

    it('should end a page that never answers with service_unavailable after the bound', async () => {
      const { service, repository, events } = rig({ rows: [row(1)] })
      repository['list']?.mockImplementation(() => new Promise(() => undefined))
      const pending = codeOf(() => service.exportWorkspaceAudit(WS))

      await jest.advanceTimersByTimeAsync(AUDIT_EXPORT_PAGE_TIMEOUT_MS + 1)

      expect(await pending).toBe(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
      expect(events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
    })

    it('should let a page answer, with a signal, and release the listener', async () => {
      const { service } = rig({ rows: [row(1)] })
      const controller = new AbortController()
      const remove = jest.spyOn(controller.signal, 'removeEventListener')

      const { result } = await drain(
        service.exportWorkspaceAudit({ ...WS, signal: controller.signal })
      )

      expect(result.rows).toBe(1)
      expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    })

    it('should release the listener when a page never answers and the bound ends the export', async () => {
      const { service, repository } = rig({ rows: [row(1)] })
      repository['list']?.mockImplementation(() => new Promise(() => undefined))
      const controller = new AbortController()
      const add = jest.spyOn(controller.signal, 'addEventListener')
      const remove = jest.spyOn(controller.signal, 'removeEventListener')
      const pending = codeOf(() =>
        service.exportWorkspaceAudit({ ...WS, signal: controller.signal })
      )

      await jest.advanceTimersByTimeAsync(AUDIT_EXPORT_PAGE_TIMEOUT_MS + 1)

      expect(await pending).toBe(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
      expect(add).toHaveBeenCalled()
      expect(remove.mock.calls).toEqual(add.mock.calls.map(([type, listener]) => [type, listener]))
    })

    it('should release the listener when the signal aborts a page in flight', async () => {
      const { service, repository } = rig({ rows: [row(1)] })
      repository['list']?.mockImplementation(() => new Promise(() => undefined))
      const controller = new AbortController()
      const add = jest.spyOn(controller.signal, 'addEventListener')
      const remove = jest.spyOn(controller.signal, 'removeEventListener')
      const pending = service.exportWorkspaceAudit({ ...WS, signal: controller.signal }).next()

      await jest.advanceTimersByTimeAsync(10)
      controller.abort(new Error('stop'))

      await expect(pending).rejects.toThrow('stop')
      expect(add).toHaveBeenCalled()
      expect(remove.mock.calls).toEqual(add.mock.calls.map(([type, listener]) => [type, listener]))
    })

    it('should release the listener when a page fails with a signal', async () => {
      const { service, repository } = rig({ rows: [row(1)] })
      repository['list']?.mockRejectedValueOnce(new Error('boom'))
      const controller = new AbortController()
      const remove = jest.spyOn(controller.signal, 'removeEventListener')

      await expect(
        drain(service.exportWorkspaceAudit({ ...WS, signal: controller.signal }))
      ).rejects.toThrow('boom')

      expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
    })
  })
})
