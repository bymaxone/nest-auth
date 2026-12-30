/**
 * @fileoverview Unit tests for the announcement of a session revocation.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import {
  announceSessionsRevoked,
  raiseRefusal,
  recordSessionsRevoked,
  revokeEverySession,
  revokeOtherSessions,
  revokeSparingOne
} from './session-revocation'
import type { SessionsRevokedEvent } from '../interfaces/auth-hooks.interface'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { AuthEventsRecorder } from '../services/auth-events.recorder'

const logger = new Logger('test')
const base: SessionsRevokedEvent = { userId: 'u1', plane: 'dashboard', reason: 'logout' }

/** A store whose one-script revocation and plain advance record the order they ran in. */
function store(
  calls: string[],
  fail?: 'sweep' | 'advance'
): Pick<AuthRedisService, 'revokeSessionsAndBumpEpoch' | 'bumpUserTokenEpoch'> {
  return {
    revokeSessionsAndBumpEpoch: jest.fn(async () => {
      calls.push('sweep')
      if (fail === 'sweep') throw new Error('sweep refused')
      return { epoch: 1, revoked: [] }
    }),
    bumpUserTokenEpoch: jest.fn(async () => {
      calls.push('advance')
      if (fail === 'advance') throw new Error('advance refused')
      return 1
    })
  }
}

describe('announceSessionsRevoked', () => {
  // Scenario: every field is known. Expected: the host receives exactly them.
  it('passes the account, tenant, reason and sessions to the host', () => {
    const onSessionsRevoked = jest.fn()

    announceSessionsRevoked({ onSessionsRevoked }, logger, {
      ...base,
      tenantId: 't1',
      sessionIds: ['a']
    })

    expect(onSessionsRevoked.mock.calls).toStrictEqual([
      [{ userId: 'u1', plane: 'dashboard', reason: 'logout', tenantId: 't1', sessionIds: ['a'] }]
    ])
  })

  // Scenario: no tenant and no session list. Expected: neither key exists. Why: an absent field
  // says "not known"; a key holding undefined reads as a value.
  it('leaves out what is not known', () => {
    const onSessionsRevoked = jest.fn()

    announceSessionsRevoked({ onSessionsRevoked }, logger, base)

    expect(onSessionsRevoked.mock.calls[0]?.[0]).toStrictEqual({ ...base })
    expect(Object.keys(onSessionsRevoked.mock.calls[0]?.[0] as object)).toEqual([
      'userId',
      'plane',
      'reason'
    ])
  })

  // Scenario: a platform event handed a tenant. Expected: none reaches the host.
  it('never names a tenant on the platform plane', () => {
    const onSessionsRevoked = jest.fn()

    announceSessionsRevoked({ onSessionsRevoked }, logger, {
      ...base,
      plane: 'platform',
      tenantId: 't1'
    })

    expect(Object.keys(onSessionsRevoked.mock.calls[0]?.[0] as object)).not.toContain('tenantId')
  })

  // Scenario: no account, no hooks, or hooks without this one. Expected: nothing happens.
  it('says nothing without an account or a hook', () => {
    const onSessionsRevoked = jest.fn()

    announceSessionsRevoked({ onSessionsRevoked }, logger, { ...base, userId: '' })

    expect(onSessionsRevoked).not.toHaveBeenCalled()
    expect(() => announceSessionsRevoked(null, logger, base)).not.toThrow()
    expect(() => announceSessionsRevoked({}, logger, base)).not.toThrow()
  })

  // Scenario: the hook throws. Expected: the caller is not told, the log names the hook.
  it('logs a throwing hook without raising', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    const hooks = {
      onSessionsRevoked(): void {
        throw new Error('host failure')
      }
    }

    expect(() => announceSessionsRevoked(hooks, logger, base)).not.toThrow()
    await new Promise((resolve) => setImmediate(resolve))

    expect(error).toHaveBeenCalledWith(expect.objectContaining({ hook: 'onSessionsRevoked' }))
    error.mockRestore()
  })

  // Scenario: a hook that reads `this`. Expected: it is called on the hooks object.
  it('calls the hook on the object that declares it', () => {
    const hooks = {
      seen: [] as string[],
      onSessionsRevoked(event: SessionsRevokedEvent): void {
        this.seen.push(event.userId)
      }
    }

    announceSessionsRevoked(hooks, logger, base)

    expect(hooks.seen).toEqual(['u1'])
  })
})

describe('revokeEverySession', () => {
  const revocation = {
    userId: 'u1',
    tenantId: 't1',
    plane: 'dashboard',
    reason: 'password_reset'
  } as const

  // Scenario: the script succeeds. Expected: one call, then the announcement, and no plain advance.
  it('ends the sessions and advances the epoch in one script, then announces', async () => {
    const calls: string[] = []
    const redis = store(calls)
    const hooks = { onSessionsRevoked: jest.fn(() => void calls.push('hook')) }

    await revokeEverySession(redis, hooks, logger, revocation)

    expect(calls).toEqual(['sweep', 'hook'])
    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledWith('u1', 't1', 'dashboard')
    expect(redis.bumpUserTokenEpoch).not.toHaveBeenCalled()
    expect(hooks.onSessionsRevoked).toHaveBeenCalledWith(revocation)
  })

  // Scenario: the script is refused. Expected: the plain advance and the removal without the epoch
  // are both still tried, nothing is announced, and the refusal reaches the caller.
  it('still ends the sessions and announces nothing when the script is refused', async () => {
    const calls: string[] = []
    const onSessionsRevoked = jest.fn()

    await expect(
      revokeEverySession(store(calls, 'sweep'), { onSessionsRevoked }, logger, revocation)
    ).rejects.toThrow('sweep refused')

    expect(calls).toEqual(['sweep', 'advance', 'sweep'])
    expect(onSessionsRevoked).not.toHaveBeenCalled()
  })

  // Scenario: the script is refused. Expected: the removal that follows it asks for no epoch
  // advance, as its last argument. Why: the epoch is what the store refused to write; a second
  // attempt at it would fail the same way and leave the sessions in place.
  it('removes the sessions without the epoch after the script is refused', async () => {
    const redis = store([], 'sweep')

    await expect(revokeEverySession(redis, null, logger, revocation)).rejects.toThrow(
      'sweep refused'
    )

    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenNthCalledWith(
      1,
      revocation.userId,
      revocation.tenantId,
      revocation.plane
    )
    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenLastCalledWith(
      revocation.userId,
      revocation.tenantId,
      revocation.plane,
      undefined,
      false
    )
  })

  // Scenario: the script and the plain advance are both refused. Expected: the script's refusal
  // is the one that reaches the caller.
  it('reports the script refusal when the plain advance is refused too', async () => {
    const redis = store([], 'sweep')
    redis.bumpUserTokenEpoch = jest.fn(async () => {
      throw new Error('advance refused')
    })

    await expect(revokeEverySession(redis, null, logger, revocation)).rejects.toThrow(
      'sweep refused'
    )
  })
})

describe('revokeSparingOne', () => {
  // Scenario: the script answers. Expected: its answer, from one call that names the session to keep.
  it('returns the script answer from one call', async () => {
    const calls: string[] = []
    const redis = store(calls)

    await expect(revokeSparingOne(redis, 'u1', 't1', 'keep')).resolves.toStrictEqual({
      epoch: 1,
      revoked: []
    })

    expect(calls).toEqual(['sweep'])
    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledWith('u1', 't1', 'dashboard', 'keep')
  })

  // Scenario: the script is refused. Expected: the epoch advance and the removal without the epoch,
  // sparing the same session, both run, and the refusal reaches the caller.
  it('ends the other sessions without the epoch when the script is refused', async () => {
    const calls: string[] = []
    const redis = store(calls, 'sweep')

    await expect(revokeSparingOne(redis, 'u1', 't1', 'keep')).rejects.toThrow('sweep refused')

    expect(calls).toEqual(['sweep', 'advance', 'sweep'])
    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenLastCalledWith(
      'u1',
      't1',
      'dashboard',
      'keep',
      false
    )
  })

  // Scenario: the epoch advance fails as well. Expected: the removal still runs.
  it('runs the removal when the plain advance fails too', async () => {
    const calls: string[] = []
    const redis = store(calls, 'sweep')
    redis.bumpUserTokenEpoch = jest.fn(async () => {
      calls.push('advance')
      throw new Error('advance refused')
    })

    await expect(revokeSparingOne(redis, 'u1', 't1', 'keep')).rejects.toThrow('sweep refused')

    expect(calls).toEqual(['sweep', 'advance', 'sweep'])
  })
})

/** A recorder whose `settle` keeps what it was given and refuses when told to. */
function recorder(refuse?: Error): { events: AuthEventsRecorder; settle: jest.Mock } {
  const settle = jest.fn(async () => {
    if (refuse) throw refuse
  })
  const events = Object.assign(Object.create(AuthEventsRecorder.prototype) as AuthEventsRecorder, {
    settle
  })
  return { events, settle }
}

describe('recordSessionsRevoked', () => {
  // Scenario: a dashboard revocation with every field. Expected: one row of the hook's own reason,
  // tenant and account, with the family and the request the site passed and no address of the account.
  it('stores the row the hook would be told, with what the site knows', async () => {
    const { events, settle } = recorder()

    const refusal = await recordSessionsRevoked(
      events,
      { ...base, tenantId: 't1', reason: 'refresh_reuse', sessionIds: ['a'] },
      { ip: '203.0.113.9', userAgent: 'agent' },
      'fam-1'
    )

    expect(refusal).toBeUndefined()
    expect(settle.mock.calls).toStrictEqual([
      [
        {
          type: 'sessions_revoked',
          plane: 'dashboard',
          tenantId: 't1',
          userId: 'u1',
          email: null,
          reason: 'refresh_reuse',
          ip: '203.0.113.9',
          userAgent: 'agent',
          sessionFamily: 'fam-1'
        }
      ]
    ])
  })

  // Scenario: a platform event handed a tenant, and no request or family. Expected: no tenant is
  // stored, the address and agent are empty and the family is null.
  it('stores no tenant on the platform plane and nothing the site does not know', async () => {
    const { events, settle } = recorder()

    await recordSessionsRevoked(events, { ...base, plane: 'platform', tenantId: 't1' })

    expect(settle.mock.calls[0]?.[0]).toMatchObject({
      plane: 'platform',
      tenantId: '',
      ip: '',
      userAgent: '',
      sessionFamily: null
    })
  })

  // Scenario: a dashboard event that names no tenant. Expected: the stored tenant is the empty
  // string, the key a dashboard row without a tenant carries.
  it('stores an empty tenant for a dashboard event that names none', async () => {
    const { events, settle } = recorder()

    await recordSessionsRevoked(events, base)

    expect(settle.mock.calls[0]?.[0]).toMatchObject({ plane: 'dashboard', tenantId: '' })
  })

  // Scenario: no account, or the event store off. Expected: nothing is stored and nothing is raised.
  it('stores nothing without an account or an event store', async () => {
    const { events, settle } = recorder()

    await expect(recordSessionsRevoked(events, { ...base, userId: '' })).resolves.toBeUndefined()
    await expect(recordSessionsRevoked(null, base)).resolves.toBeUndefined()

    expect(settle).not.toHaveBeenCalled()
  })

  // Scenario: the store refuses the append. Expected: the refusal is returned, not thrown, and
  // raising it throws the store's own error.
  it('returns the refusal for the caller to raise', async () => {
    const refused = new Error('append refused')
    const { events } = recorder(refused)

    const refusal = await recordSessionsRevoked(events, base)

    expect(refusal).toStrictEqual({ refused })
    expect(() => raiseRefusal(refusal)).toThrow(refused)
    expect(() => raiseRefusal(undefined)).not.toThrow()
  })
})

describe('revokeEverySession with the event store', () => {
  const revocation = {
    userId: 'u1',
    tenantId: 't1',
    plane: 'dashboard',
    reason: 'password_reset'
  } as const

  // Scenario: the sweep succeeds and the host has no hook. Expected: the row waits for the step, then is stored.
  it('stores the row when the step runs, without a hook', async () => {
    const { events, settle } = recorder()

    const row = await revokeEverySession(store([]), null, logger, revocation, events)

    expect(settle).not.toHaveBeenCalled()
    await expect(row()).resolves.toBeUndefined()
    expect(settle).toHaveBeenCalledTimes(1)
    expect(settle.mock.calls[0]?.[0]).toMatchObject({ reason: 'password_reset', tenantId: 't1' })
  })

  // Scenario: the store refuses the append. Expected: the sweep and the hook ran, and the step raises the store's error.
  it('raises the refusal from the step after the hook was told', async () => {
    const refused = new Error('append refused')
    const onSessionsRevoked = jest.fn()

    const row = await revokeEverySession(
      store([]),
      { onSessionsRevoked },
      logger,
      revocation,
      recorder(refused).events
    )

    expect(onSessionsRevoked).toHaveBeenCalledTimes(1)
    await expect(row()).rejects.toBe(refused)
  })

  // Scenario: the sweep itself is refused. Expected: nothing is recorded, and the sweep's error is raised.
  it('stores no row for a sweep the store refused', async () => {
    const { events, settle } = recorder()

    await expect(
      revokeEverySession(store([], 'sweep'), null, logger, revocation, events)
    ).rejects.toThrow('sweep refused')

    expect(settle).not.toHaveBeenCalled()
  })
})

describe('revokeOtherSessions', () => {
  const account = {
    userId: 'u1',
    tenantId: 't1',
    currentSessionHash: 'presented',
    reason: 'password_changed'
  } as const

  /** The dependencies a caller hands over, with the kept session resolved by `resolveKept`. */
  function depsOver(
    redis: ReturnType<typeof store>,
    resolveKept: (hash: string) => Promise<string>,
    events: AuthEventsRecorder | null = null
  ): Parameters<typeof revokeOtherSessions>[0] {
    return { redis, hooks: null, logger, events, resolveKept }
  }

  // Scenario: the kept session is live. Expected: it is spared, and the row waits for the step.
  it('spares the resolved session and stores the row when the step runs', async () => {
    const { events, settle } = recorder()
    const redis = store([])

    const row = await revokeOtherSessions(
      depsOver(redis, async () => 'successor', events),
      account
    )

    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledWith(
      'u1',
      't1',
      'dashboard',
      'successor'
    )
    expect(settle).not.toHaveBeenCalled()
    await row()
    expect(settle.mock.calls[0]?.[0]).toMatchObject({
      reason: 'password_changed',
      tenantId: 't1',
      plane: 'dashboard'
    })
  })

  // Scenario: the kept session rotates between the resolution and the script. Expected: it is
  // resolved again, and the second attempt spares its successor.
  it('resolves the kept session again after the script finds it gone', async () => {
    const redis = store([])
    ;(redis.revokeSessionsAndBumpEpoch as jest.Mock).mockResolvedValueOnce(null)
    const resolveKept = jest.fn().mockResolvedValueOnce('old').mockResolvedValueOnce('new')

    await revokeOtherSessions(depsOver(redis, resolveKept), account)

    expect(resolveKept).toHaveBeenCalledTimes(2)
    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenLastCalledWith(
      'u1',
      't1',
      'dashboard',
      'new'
    )
  })

  // Scenario: the kept session is gone on every attempt. Expected: SESSION_NOT_FOUND after three
  // attempts, and no row.
  it('refuses with session_not_found after three attempts and stores no row', async () => {
    const { events, settle } = recorder()
    const redis = store([])
    ;(redis.revokeSessionsAndBumpEpoch as jest.Mock).mockResolvedValue(null)
    const resolveKept = jest.fn(async () => 'gone')

    await expect(
      revokeOtherSessions(depsOver(redis, resolveKept, events), account)
    ).rejects.toMatchObject({
      response: { error: { code: 'auth.session_not_found' } }
    })

    expect(resolveKept).toHaveBeenCalledTimes(3)
    expect(settle).not.toHaveBeenCalled()
  })

  // Scenario: the store refuses the append. Expected: the step raises the store's error.
  it('raises the refusal from the step', async () => {
    const refused = new Error('append refused')

    const row = await revokeOtherSessions(
      depsOver(store([]), async () => 'kept', recorder(refused).events),
      account
    )

    await expect(row()).rejects.toBe(refused)
  })
})
