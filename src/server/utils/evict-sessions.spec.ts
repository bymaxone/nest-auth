/**
 * @fileoverview Unit tests for the removal of the sessions the session limit pushed out.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { AuthEventsRecorder } from '../services/auth-events.recorder'

import { evictSessions } from './evict-sessions'
import { underDeadline } from './request-deadline'
import type { EvictionStore } from './evict-sessions'

const request = {
  userId: 'u1',
  tenantId: 't1',
  ip: 'ip',
  userAgent: 'ua',
  index: 'sess:x',
  limit: 1,
  jwt: { accessExpiresIn: '15m' }
}
const familyOf = {
  'rt:a': '3f2b8c1e-9d4a-4f6b-8a2e-1c5d7e9f0a1b',
  'rt:b': '7a1c2d3e-4b5f-4a6c-9d8e-0f1a2b3c4d5e'
}
const entries = [
  { member: 'rt:a', memberHash: 'a' },
  { member: 'rt:b', memberHash: 'b' }
]

/** A store that refuses to delete the keys named. */
function store(refused: string[] = [], siblings: string[] = []): EvictionStore {
  return {
    revokeFamily: jest.fn(async () => ({
      removed: siblings.length,
      sessionHashes: siblings,
      ownerId: 'u1',
      tenantId: 't1'
    })),
    readSessionOwner: jest.fn(async (key: string) => ({
      userId: 'u1',
      tenantId: 't1',
      familyId: familyOf[key as keyof typeof familyOf]
    })),
    setRevocation: jest.fn(async (key: string) => {
      if (refused.includes(key)) throw new Error('refused')
    }),
    del: jest.fn(async (key: string) => {
      if (refused.includes(key)) throw new Error('refused')
      return true
    }),
    srem: jest.fn(async () => 1),
    smembers: jest.fn(async () => ['rt:a', 'rt:b', 'rt:c'])
  }
}

describe('evictSessions', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  // Scenario: the deadline fires after the first session was removed. Expected: the pass rejects
  // with the host's reason, deletes no further session, and still announces the one it removed.
  it('stops at the next session once the deadline aborted and announces what it removed', async () => {
    const controller = new AbortController()
    const reason = new Error('Request deadline exceeded')
    const redis = store()
    const hooks = { onSessionsRevoked: jest.fn(), onSessionEvicted: jest.fn() }
    jest.mocked(redis.setRevocation).mockImplementationOnce(async () => {
      controller.abort(reason)
    })

    await expect(
      underDeadline(controller.signal, () =>
        evictSessions(redis, hooks, new Logger(), request, entries)
      )
    ).rejects.toBe(reason)

    expect(redis.smembers).not.toHaveBeenCalled()
    expect(redis.del).not.toHaveBeenCalledWith('rt:b')
    expect(hooks.onSessionEvicted).toHaveBeenCalledTimes(1)
    expect(hooks.onSessionEvicted.mock.calls[0]?.[1]).toBe('a')
    expect(hooks.onSessionsRevoked).toHaveBeenCalledTimes(1)
    expect(hooks.onSessionsRevoked).toHaveBeenCalledWith({
      userId: 'u1',
      tenantId: 't1',
      plane: 'dashboard',
      reason: 'session_evicted',
      sessionIds: ['a']
    })
  })

  // Scenario: the deadline fires while the index is read again before the second session. Expected:
  // the pass rejects with the host's reason, the second session is not removed, and the first is
  // still announced.
  it('removes no further session when the deadline aborts during the read of the index', async () => {
    const controller = new AbortController()
    const reason = new Error('Request deadline exceeded')
    const redis = store()
    const hooks = { onSessionsRevoked: jest.fn(), onSessionEvicted: jest.fn() }
    jest.mocked(redis.smembers).mockImplementationOnce(async () => {
      controller.abort(reason)
      return ['rt:a', 'rt:b', 'rt:c']
    })

    await expect(
      underDeadline(controller.signal, () =>
        evictSessions(redis, hooks, new Logger(), request, entries)
      )
    ).rejects.toBe(reason)

    expect(redis.del).not.toHaveBeenCalledWith('rt:b')
    expect(hooks.onSessionsRevoked).toHaveBeenCalledTimes(1)
    expect(hooks.onSessionsRevoked).toHaveBeenCalledWith({
      userId: 'u1',
      tenantId: 't1',
      plane: 'dashboard',
      reason: 'session_evicted',
      sessionIds: ['a']
    })
  })

  // Scenario: the deadline fires while the owner of the second session is read. Expected: the pass
  // rejects with the host's reason, that session is not deleted, and only the first is announced.
  it('deletes no session when the deadline aborts while its owner is read', async () => {
    const controller = new AbortController()
    const reason = new Error('Request deadline exceeded')
    const redis = store()
    const hooks = { onSessionsRevoked: jest.fn(), onSessionEvicted: jest.fn() }
    jest.mocked(redis.readSessionOwner).mockImplementationOnce(async (key: string) => ({
      userId: 'u1',
      tenantId: 't1',
      familyId: familyOf[key as keyof typeof familyOf]
    }))
    jest.mocked(redis.readSessionOwner).mockImplementationOnce(async (key: string) => {
      controller.abort(reason)
      return { userId: 'u1', tenantId: 't1', familyId: familyOf[key as keyof typeof familyOf] }
    })

    await expect(
      underDeadline(controller.signal, () =>
        evictSessions(redis, hooks, new Logger(), request, entries)
      )
    ).rejects.toBe(reason)

    expect(redis.del).not.toHaveBeenCalledWith('rt:b')
    expect(hooks.onSessionEvicted).toHaveBeenCalledTimes(1)
    expect(hooks.onSessionsRevoked).toHaveBeenCalledTimes(1)
    expect(hooks.onSessionsRevoked).toHaveBeenCalledWith(
      expect.objectContaining({ sessionIds: ['a'] })
    )
  })

  // Scenario: two sessions pushed out. Expected: each removed from every key, one hook each, and
  // one revocation event naming both.
  it('removes each session and announces the pass once', async () => {
    const redis = store()
    const hooks = { onSessionsRevoked: jest.fn(), onSessionEvicted: jest.fn() }

    await evictSessions(redis, hooks, new Logger(), request, entries)

    expect((redis.del as jest.Mock).mock.calls.flat()).toEqual(['rt:a', 'sd:a', 'rt:b', 'sd:b'])
    expect((redis.srem as jest.Mock).mock.calls).toEqual([
      ['sess:x', 'rt:a'],
      ['sess:x', 'rt:b']
    ])
    expect(hooks.onSessionEvicted.mock.calls.map((call) => call[1])).toEqual(['a', 'b'])
    expect(hooks.onSessionsRevoked.mock.calls).toStrictEqual([
      [
        {
          userId: 'u1',
          plane: 'dashboard',
          reason: 'session_evicted',
          tenantId: 't1',
          sessionIds: ['a', 'b']
        }
      ]
    ])
  })

  // Scenario: the evicted session shares its sign-in with others. Expected: all named, each once,
  // and one eviction hook for the session the limit chose.
  it('names the other sessions of an evicted sign-in', async () => {
    const hooks = { onSessionsRevoked: jest.fn(), onSessionEvicted: jest.fn() }
    const redis = store([], ['c', 'a'])

    await evictSessions(redis, hooks, new Logger(), request, [{ member: 'rt:a', memberHash: 'a' }])

    expect(redis.revokeFamily).toHaveBeenCalledWith(familyOf['rt:a'], 'dashboard')
    expect(hooks.onSessionsRevoked).toHaveBeenCalledWith(
      expect.objectContaining({ sessionIds: ['a', 'c'] })
    )
    expect(hooks.onSessionEvicted.mock.calls.map((call) => call[1])).toEqual(['a'])
  })

  // Scenario: an evicted sign-in is removed and its entry refused. Expected: the siblings named.
  it('names the siblings when the entry of an evicted sign-in is refused', async () => {
    const onSessionsRevoked = jest.fn()
    const redis = store([`rvs:${familyOf['rt:a']}`], ['c'])

    await evictSessions(redis, { onSessionsRevoked }, new Logger(), request, [
      { member: 'rt:a', memberHash: 'a' }
    ])

    expect(onSessionsRevoked).toHaveBeenCalledWith(
      expect.objectContaining({ sessionIds: ['a', 'c'] })
    )
  })

  // Scenario: one session cannot be deleted. Expected: only the deleted one is named.
  it('names only the sessions it deleted', async () => {
    const onSessionsRevoked = jest.fn()

    await evictSessions(store(['rt:a']), { onSessionsRevoked }, new Logger(), request, entries)

    expect(onSessionsRevoked).toHaveBeenCalledWith(expect.objectContaining({ sessionIds: ['b'] }))
  })

  // Scenario: the session key is deleted and its detail record is refused. Expected: still named.
  // Why: the session can no longer be refreshed.
  it('names a session whose cleanup failed after its deletion', async () => {
    const onSessionsRevoked = jest.fn()

    await evictSessions(store(['sd:a']), { onSessionsRevoked }, new Logger(), request, [
      { member: 'rt:a', memberHash: 'a' }
    ])

    expect(onSessionsRevoked).toHaveBeenCalledWith(expect.objectContaining({ sessionIds: ['a'] }))
  })

  // Scenario: nothing could be deleted. Expected: no event.
  it('announces nothing when it deleted nothing', async () => {
    const onSessionsRevoked = jest.fn()

    await evictSessions(
      store(['rt:a', 'rt:b']),
      { onSessionsRevoked },
      new Logger(),
      request,
      entries
    )

    expect(onSessionsRevoked).not.toHaveBeenCalled()
  })

  // Scenario: two sessions pushed out. Expected: the access tokens of each are ended.
  it('ends the access tokens of each evicted session', async () => {
    const redis = store()

    await evictSessions(redis, null, new Logger(), request, entries)

    expect((redis.setRevocation as jest.Mock).mock.calls).toEqual([
      [`rvs:${familyOf['rt:a']}`, '1', 960],
      [`rvs:${familyOf['rt:b']}`, '1', 960]
    ])
  })

  // Scenario: the session cannot be deleted. Expected: its access tokens are left alone.
  // Why: it was not evicted.
  it('ends no access token of a session it could not delete', async () => {
    const redis = store(['rt:a'])

    await evictSessions(redis, null, new Logger(), request, [{ member: 'rt:a', memberHash: 'a' }])

    expect(redis.setRevocation).not.toHaveBeenCalled()
  })

  // Scenario: the entry is refused. Expected: the index and detail cleanup still run, and the
  // session is still named.
  it('finishes the cleanup when the entry is refused', async () => {
    const redis = store([`rvs:${familyOf['rt:a']}`])
    const onSessionsRevoked = jest.fn()

    await evictSessions(redis, { onSessionsRevoked }, new Logger(), request, [
      { member: 'rt:a', memberHash: 'a' }
    ])

    expect(redis.srem).toHaveBeenCalledWith('sess:x', 'rt:a')
    expect(redis.del).toHaveBeenCalledWith('sd:a')
    expect(onSessionsRevoked).toHaveBeenCalledWith(expect.objectContaining({ sessionIds: ['a'] }))
  })

  // Scenario: two over the limit, and ending the first sign-in removes a second counted session.
  // Expected: the next session chosen is left alone.
  it('stops once the sign-ins it ended cover the excess', async () => {
    const redis = store([], ['a', 'c'])
    const hooks = { onSessionEvicted: jest.fn(), onSessionsRevoked: jest.fn() }

    await evictSessions(redis, hooks, new Logger(), request, entries)

    expect((redis.del as jest.Mock).mock.calls.flat()).toEqual(['rt:a', 'sd:a'])
    expect(hooks.onSessionEvicted.mock.calls.map((call) => call[1])).toEqual(['a'])
    expect(hooks.onSessionsRevoked).toHaveBeenCalledWith(
      expect.objectContaining({ sessionIds: ['a', 'c'] })
    )
  })

  // Scenario: the sign-in names a session the limit did not count. Expected: it covers nothing.
  it('does not count a session that was not in the index', async () => {
    const redis = store([], ['a', 'gone'])

    await evictSessions(redis, null, new Logger(), request, entries)

    expect(redis.del).toHaveBeenCalledWith('rt:b')
  })

  // Scenario: a session the limit chose went with an earlier one's sign-in. Expected: still
  // reported as evicted, though enough are already gone.
  it('reports a chosen session that left with an earlier one', async () => {
    const onSessionEvicted = jest.fn()

    await evictSessions(store([], ['a', 'b']), { onSessionEvicted }, new Logger(), request, entries)

    expect(onSessionEvicted.mock.calls.map((call) => call[1])).toEqual(['a', 'b'])
  })

  // Scenario: two chosen. Expected: the index is read once, after the first removal and before the
  // second.
  it('reads the index again only after a removal', async () => {
    const redis = store()

    await evictSessions(redis, null, new Logger(), request, entries)

    expect(redis.smembers).toHaveBeenCalledTimes(1)
    expect(redis.smembers).toHaveBeenCalledWith('sess:x')
    expect(jest.mocked(redis.del).mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(redis.smembers).mock.invocationCallOrder[0] ?? 0
    )
  })

  // Scenario: the index still lists a removed session. Expected: not counted, so the account is
  // within the limit and the next chosen one stays.
  it('does not count a removed session the index still lists', async () => {
    const redis = store()
    jest.mocked(redis.srem).mockRejectedValue(new Error('refused'))

    await evictSessions(redis, null, new Logger(), { ...request, limit: 2 }, entries)

    expect(redis.del).not.toHaveBeenCalledWith('rt:b')
  })

  // Scenario: the index holds a grace pointer. Expected: it is not a session.
  it('counts only sessions against the limit', async () => {
    const redis = store()
    jest.mocked(redis.smembers).mockResolvedValue(['rt:b', 'rp:old'])

    await evictSessions(redis, null, new Logger(), request, entries)

    expect(redis.del).not.toHaveBeenCalledWith('rt:b')
  })

  // Scenario: the read before the second of three fails. Expected: that one is left alone and
  // reported to the log only, and the third reads again and goes.
  it('ends no session without reading the index', async () => {
    const redis = store()
    const onSessionEvicted = jest.fn()
    jest.mocked(redis.smembers).mockRejectedValueOnce(new Error('refused'))
    const three = [...entries, { member: 'rt:c', memberHash: 'c' }]

    await evictSessions(redis, { onSessionEvicted }, new Logger(), { ...request, limit: 0 }, three)

    expect(redis.del).not.toHaveBeenCalledWith('rt:b')
    expect(redis.del).toHaveBeenCalledWith('rt:c')
    expect(onSessionEvicted.mock.calls.map((call) => call[1])).toEqual(['a', 'c'])
    expect(redis.smembers).toHaveBeenCalledTimes(2)
    expect(Logger.prototype.error).toHaveBeenCalledTimes(1)
  })

  /** A recorder whose `settle` answers as `outcome` says. */
  const recorder = (outcome: 'stored' | 'refused'): AuthEventsRecorder & { settle: jest.Mock } =>
    Object.assign(Object.create(AuthEventsRecorder.prototype) as AuthEventsRecorder, {
      settle: jest.fn(async () => {
        if (outcome === 'refused') throw new Error('store down')
      })
    })

  // Scenario: a pass that removed two sessions, with no hook. Expected: one row naming the request, the
  // reason and the account, and nothing returned.
  it('stores one sessions_revoked row for a pass with no hook', async () => {
    const events = recorder('stored')

    const refusal = await evictSessions(
      store(),
      null,
      new Logger(),
      { ...request, limit: 0 },
      entries,
      events
    )

    expect(refusal).toBeUndefined()
    expect(events.settle).toHaveBeenCalledTimes(1)
    expect(events.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'sessions_revoked',
        reason: 'session_evicted',
        userId: 'u1',
        tenantId: 't1',
        ip: 'ip',
        userAgent: 'ua'
      })
    )
  })

  // Scenario: the row is refused. Expected: the refusal is returned, not thrown, after the hook was told.
  it('returns the refusal of the row instead of raising it', async () => {
    const hooks = { onSessionsRevoked: jest.fn() }

    const refusal = await evictSessions(
      store(),
      hooks,
      new Logger(),
      { ...request, limit: 0 },
      entries,
      recorder('refused')
    )

    expect(refusal).toEqual({ refused: expect.any(Error) })
    expect(hooks.onSessionsRevoked).toHaveBeenCalledTimes(1)
  })

  // Scenario: the deadline cut the pass. Expected: the pass rejects with the host's reason.
  it('does not replace the error of a cut request with the refusal', async () => {
    const controller = new AbortController()
    const reason = new Error('Request deadline exceeded')
    const redis = store()
    jest.mocked(redis.setRevocation).mockImplementationOnce(async () => {
      controller.abort(reason)
    })

    const events = recorder('refused')

    await expect(
      underDeadline(controller.signal, () =>
        evictSessions(redis, null, new Logger(), request, entries, events)
      )
    ).rejects.toBe(reason)

    expect(events.settle).toHaveBeenCalledTimes(1)
  })
})
