/**
 * @fileoverview Unit tests for the announcement of a session revocation.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { announceSessionsRevoked, revokeEverySession, revokeSparingOne } from './session-revocation'
import type { SessionsRevokedEvent } from '../interfaces/auth-hooks.interface'
import type { AuthRedisService } from '../redis/auth-redis.service'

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
