/**
 * @fileoverview The report that a scheduled deletion has come due: who reports, how often, and what a
 * failing hook or store does to the lookup that found it.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { stubOf } from '../__tests__/stub-of'
import type { AuthTenant } from '../interfaces/tenant-registry.interface'
import type { AdminAuditEvent } from '../interfaces/admin-audit.interface'
import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { forgetDeletionDue, reportDeletionDue as report } from './tenant-deletion-due'
import type { GateTenant } from './tenant-registry-cache'

const NOW = new Date('2026-06-01T00:00:00Z')
const DUE = new Date('2026-05-31T00:00:00Z')

function row(patch: Partial<GateTenant> = {}): GateTenant {
  return {
    id: 'acme-id',
    status: 'pending_deletion',
    version: 3,
    hostLabel: 'acme',
    domains: [],
    deletionScheduledFor: DUE,
    ...patch
  } as GateTenant
}

interface Store {
  readonly redis: AuthRedisService
  readonly keys: Map<string, { value: string; ttl: number | undefined }>
  fails: 'none' | 'claim' | 'set' | 'del'
}

function store(): Store {
  const keys = new Map<string, { value: string; ttl: number | undefined }>()
  const state: Store = {
    keys,
    fails: 'none',
    redis: stubOf<AuthRedisService>({
      setIfAbsent: jest.fn((key: string, value: string, ttl: number) => {
        if (state.fails === 'claim') return Promise.reject(new Error('redis down'))
        if (keys.has(key)) return Promise.resolve(false)
        keys.set(key, { value, ttl })
        return Promise.resolve(true)
      }),
      set: jest.fn((key: string, value: string, ttl?: number) => {
        if (state.fails === 'set') return Promise.reject(new Error('redis down'))
        keys.set(key, { value, ttl })
        return Promise.resolve()
      }),
      del: jest.fn((key: string) => {
        if (state.fails === 'del') return Promise.reject(new Error('redis down'))
        return Promise.resolve(keys.delete(key))
      })
    })
  }
  return state
}

const logger = new Logger('test')

type Read = (id: string) => Promise<AuthTenant | null>

/** The full row a registry holds for the tenant of `row()`, with the fields a case changes. */
function stored(patch: Partial<AuthTenant> = {}): AuthTenant {
  return {
    id: 'acme-id',
    hostLabel: 'acme',
    domains: [],
    displayName: 'Acme',
    status: 'pending_deletion',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    suspendedAt: null,
    deletionScheduledFor: DUE,
    metadata: {},
    version: 3,
    ...patch
  }
}

/** A registry that holds the very row the lookup read. */
const agreeing =
  (tenant: GateTenant): Read =>
  () =>
    Promise.resolve(
      stored({
        id: tenant.id,
        status: tenant.status,
        deletionScheduledFor: tenant.deletionScheduledFor
      })
    )

/** Reports with a registry that, unless the case says otherwise, agrees with the row the lookup read. */
function reportDeletionDue(
  redis: AuthRedisService,
  hooks: IAuthHooks | undefined,
  log: Logger,
  tenant: GateTenant,
  now: Date,
  read: Read = agreeing(tenant)
): Promise<void> {
  return report(redis, hooks, log, read, tenant, now)
}

function hooksOf(events: AdminAuditEvent[], fails = false): IAuthHooks {
  return {
    onAdminAction: (event: AdminAuditEvent): Promise<void> => {
      events.push(event)
      return fails ? Promise.reject(new Error('audit down')) : Promise.resolve()
    }
  }
}

describe('reportDeletionDue', () => {
  /** How many entries the logger took, whatever their level. */
  function logged(): number {
    return [logger.warn, logger.error, logger.log].reduce(
      (sum, method) => sum + jest.mocked(method).mock.calls.length,
      0
    )
  }

  beforeEach(() => {
    jest.spyOn(logger, 'warn').mockImplementation(() => undefined)
    jest.spyOn(logger, 'error').mockImplementation(() => undefined)
    jest.spyOn(logger, 'log').mockImplementation(() => undefined)
  })

  // Scenario: a lookup reads a pending row whose instant has passed. Expected: one event, a system
  // actor, the tenant as target, the instant in the details; the reported marker lasts ninety days.
  it('reports a due deletion once', async () => {
    const s = store()
    const events: AdminAuditEvent[] = []

    await reportDeletionDue(s.redis, hooksOf(events), logger, row(), NOW)
    await reportDeletionDue(s.redis, hooksOf(events), logger, row(), NOW)

    expect(events).toEqual([
      {
        action: 'auth.tenant.deletion_due',
        actor: { id: 'system' },
        target: { type: 'tenant', id: 'acme-id' },
        outcome: 'succeeded',
        at: NOW.toISOString(),
        details: { deletionScheduledFor: DUE.toISOString() }
      }
    ])
    const [marker] = [...s.keys.values()]
    expect(marker).toEqual({ value: '1', ttl: 90 * 86_400 })
  })

  it.each([
    ['an active row', row({ status: 'active', deletionScheduledFor: null })],
    ['a suspended row', row({ status: 'suspended', deletionScheduledFor: null })],
    ['an instant still ahead', row({ deletionScheduledFor: new Date(NOW.getTime() + 1) })],
    ['a pending row with no instant', row({ deletionScheduledFor: null })],
    ['a suspended row that carries a past instant', row({ status: 'suspended' })],
    ['an active row that carries a past instant', row({ status: 'active' })]
  ])('reports nothing for %s', async (_name, tenant) => {
    const s = store()
    const events: AdminAuditEvent[] = []

    await reportDeletionDue(s.redis, hooksOf(events), logger, tenant, NOW)

    expect(events).toEqual([])
    expect(s.keys.size).toBe(0)
  })

  // Scenario: the cache holds a row due at DUE, but the registry no longer agrees: the deletion was cancelled,
  // moved to a later instant, the tenant is gone, or the read fails. Expected: no event, no marker of ninety
  // days, the claim left to expire, and a lookup that answers normally.
  describe('a cached row the registry does not confirm', () => {
    const held = (patch: Partial<AuthTenant>): Read => {
      return () => Promise.resolve(stored(patch))
    }
    // "Active again" is the row a cancel really leaves (the status changes and the instant is cleared); each of the
    // other rows changes one thing against what the lookup read, so each check is the only one that stops it.
    it.each([
      ['the tenant is active again', held({ status: 'active', deletionScheduledFor: null }), 0],
      ['the status is another one at the same instant', held({ status: 'suspended' }), 0],
      [
        'the deletion moved to a later instant',
        held({ deletionScheduledFor: new Date(NOW.getTime() + 86_400_000) }),
        0
      ],
      ['the registry has no such tenant', () => Promise.resolve(null), 0],
      ['the registry answers another tenant', held({ id: 'other-id' }), 0],
      [
        'the registry answers an instant that is not a Date',
        held({ deletionScheduledFor: 5 as never }),
        0
      ],
      ['the read rejects', () => Promise.reject(new Error('db down')), 1]
    ])('reports nothing when %s', async (_name, read, failures) => {
      const s = store()
      const events: AdminAuditEvent[] = []

      await expect(
        reportDeletionDue(s.redis, hooksOf(events), logger, row(), NOW, read)
      ).resolves.toBeUndefined()

      expect(events).toEqual([])
      expect([...s.keys.values()]).toEqual([{ value: '1', ttl: 60 }])
      expect(logged()).toBe(failures)
    })

    it('reports nothing when the read hangs past the deadline', async () => {
      jest.useFakeTimers()
      try {
        const s = store()
        const events: AdminAuditEvent[] = []
        const lookup = reportDeletionDue(
          s.redis,
          hooksOf(events),
          logger,
          row(),
          NOW,
          () => new Promise(() => undefined)
        )

        await jest.advanceTimersByTimeAsync(3000)
        await expect(lookup).resolves.toBeUndefined()

        expect(events).toEqual([])
        expect([...s.keys.values()]).toEqual([{ value: '1', ttl: 60 }])
        expect(logged()).toBe(1)
      } finally {
        jest.useRealTimers()
      }
    })

    it('reports once when the registry agrees', async () => {
      const events: AdminAuditEvent[] = []
      const read = jest.fn(agreeing(row()))

      await reportDeletionDue(store().redis, hooksOf(events), logger, row(), NOW, read)

      expect(read).toHaveBeenCalledWith('acme-id')
      expect(events).toHaveLength(1)
    })
  })

  it('reports at the instant itself', async () => {
    const events: AdminAuditEvent[] = []
    await reportDeletionDue(
      store().redis,
      hooksOf(events),
      logger,
      row({ deletionScheduledFor: NOW }),
      NOW
    )
    expect(events).toHaveLength(1)
  })

  it.each([
    ['no hooks', undefined],
    ['hooks without onAdminAction', {}]
  ])('claims nothing with %s', async (_name, hooks) => {
    const s = store()
    await reportDeletionDue(s.redis, hooks, logger, row(), NOW)
    expect(s.keys.size).toBe(0)
  })

  // Scenario: the hook throws. Expected: the lookup is not failed, the claim is left to expire
  // (sixty seconds) and no ninety-day marker is written, so a later lookup reports again.
  it('leaves the claim to expire when the hook throws', async () => {
    const s = store()
    const events: AdminAuditEvent[] = []

    await expect(
      reportDeletionDue(s.redis, hooksOf(events, true), logger, row(), NOW)
    ).resolves.toBeUndefined()

    expect([...s.keys.values()]).toEqual([{ value: '1', ttl: 60 }])
    expect(events).toHaveLength(1)
  })

  // Scenario: the host's hook never settles, or settles after the three seconds. Expected: the lookup is answered at the
  // deadline, one entry is logged, no marker of ninety days is written and the claim is left to expire.
  describe('a hook that does not answer in time', () => {
    beforeEach(() => jest.useFakeTimers())
    afterEach(() => jest.useRealTimers())

    it('answers at the deadline when the hook never settles', async () => {
      const s = store()
      const hooks: IAuthHooks = { onAdminAction: () => new Promise<void>(() => undefined) }

      const lookup = reportDeletionDue(s.redis, hooks, logger, row(), NOW)
      await jest.advanceTimersByTimeAsync(2999)
      const early = jest.fn()
      void lookup.then(early)
      await jest.advanceTimersByTimeAsync(0)
      expect(early).not.toHaveBeenCalled()
      await jest.advanceTimersByTimeAsync(1)

      await expect(lookup).resolves.toBeUndefined()
      expect(logged()).toBe(1)
      expect([...s.keys.values()]).toEqual([{ value: '1', ttl: 60 }])
    })

    it('writes no marker when the hook settles after the deadline', async () => {
      const s = store()
      let finish: () => void = () => undefined
      const hooks: IAuthHooks = {
        onAdminAction: () =>
          new Promise<void>((resolve) => {
            finish = resolve
          })
      }

      const lookup = reportDeletionDue(s.redis, hooks, logger, row(), NOW)
      await jest.advanceTimersByTimeAsync(3000)
      await lookup
      finish()
      await jest.advanceTimersByTimeAsync(10)

      expect(logged()).toBe(1)
      expect([...s.keys.values()]).toEqual([{ value: '1', ttl: 60 }])
    })
  })

  // Scenario: a row whose instant is not a Date reaches the report, as it can with the cache off. Expected: the lookup is
  // answered and the fault is logged once, never thrown.
  it.each([
    ['a string', '2026-05-31T00:00:00Z'],
    ['absent', undefined]
  ])('logs a row whose instant is %s and does not throw', async (_name, instant) => {
    const s = store()

    await expect(
      reportDeletionDue(
        s.redis,
        hooksOf([]),
        logger,
        Object.assign(row(), { deletionScheduledFor: instant }),
        NOW
      )
    ).resolves.toBeUndefined()

    expect(logged()).toBe(1)
    expect(s.keys.size).toBe(0)
  })

  it('reports again after the claim of a failed report is gone', async () => {
    const s = store()
    const events: AdminAuditEvent[] = []
    await reportDeletionDue(s.redis, hooksOf(events, true), logger, row(), NOW)
    s.keys.clear()

    await reportDeletionDue(s.redis, hooksOf(events), logger, row(), NOW)

    expect(events).toHaveLength(2)
  })

  it.each(['claim', 'set'] as const)(
    'never fails the lookup when the store fails at %s',
    async (at) => {
      const s = store()
      s.fails = at

      await expect(
        reportDeletionDue(s.redis, hooksOf([]), logger, row(), NOW)
      ).resolves.toBeUndefined()
    }
  )

  it('a deletion scheduled again for another instant is reported again', async () => {
    const s = store()
    const events: AdminAuditEvent[] = []
    await reportDeletionDue(s.redis, hooksOf(events), logger, row(), NOW)

    await reportDeletionDue(
      s.redis,
      hooksOf(events),
      logger,
      row({ deletionScheduledFor: new Date(DUE.getTime() + 1000) }),
      NOW
    )

    expect(events).toHaveLength(2)
  })
})

describe('forgetDeletionDue', () => {
  it('removes the marker of that instant, so the same instant reports again', async () => {
    const s = store()
    const events: AdminAuditEvent[] = []
    await reportDeletionDue(s.redis, hooksOf(events), logger, row(), NOW)

    await forgetDeletionDue(s.redis, 'acme-id', DUE)
    await reportDeletionDue(s.redis, hooksOf(events), logger, row(), NOW)

    expect(events).toHaveLength(2)
  })

  it('lets a store failure reach the caller', async () => {
    const s = store()
    s.fails = 'del'
    await expect(forgetDeletionDue(s.redis, 'acme-id', DUE)).rejects.toThrow('redis down')
  })
})
