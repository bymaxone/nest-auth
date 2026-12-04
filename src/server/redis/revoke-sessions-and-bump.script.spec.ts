/**
 * @fileoverview The one script that advances an account's token epoch and ends its sessions.
 *
 * @layer Test
 */

import { Redis } from 'ioredis'

import { AuthRedisService } from './auth-redis.service'
import { REVOKE_SESSIONS_AND_BUMP_LUA } from './revocation-scripts'
import type { ResolvedOptions } from '../config/resolved-options'
import { sessionIndexKey, tokenEpochKey } from '../constants/user-keys'
import { TOKEN_EPOCH_RETENTION_SECONDS } from '../constants/token-epoch'

const HMAC = 'revoke-and-bump-spec-key'

/** The service over a client whose `EVAL` is recorded and answers `reply`. */
function recording(reply: unknown) {
  const evalMock = jest.fn((..._args: unknown[]): Promise<unknown> => Promise.resolve(reply))
  const client: Redis = Object.assign(Object.create(null), { eval: evalMock })
  const options: ResolvedOptions = Object.assign(Object.create(null), {
    redisNamespace: 'spec',
    hmacKey: HMAC
  })
  return { service: new AuthRedisService(client, options), evalMock }
}

describe('revokeSessionsAndBumpEpoch', () => {
  // Scenario: a dashboard account. Expected: one EVAL of the script over its index and its epoch,
  // and the epoch the script returned. Why: two calls leave a gap a sign-in can fall into.
  it('runs the sweep and the epoch advance as one script on the dashboard plane', async () => {
    const { service, evalMock } = recording([4])

    await expect(
      service.revokeSessionsAndBumpEpoch('u1', 't1', 'dashboard')
    ).resolves.toStrictEqual({
      epoch: 4,
      revoked: []
    })

    expect(evalMock.mock.calls).toStrictEqual([
      [
        REVOKE_SESSIONS_AND_BUMP_LUA,
        2,
        `spec:${sessionIndexKey('dashboard', 'u1', HMAC, 't1')}`,
        `spec:${tokenEpochKey('dashboard', 'u1', HMAC, 't1')}`,
        'spec',
        'rt:',
        'rp:',
        'sd:',
        String(TOKEN_EPOCH_RETENTION_SECONDS),
        ''
      ]
    ])
  })

  // Scenario: an administrator. Expected: the platform prefixes and the platform keys.
  it('uses the platform prefixes and keys on the platform plane', async () => {
    const { service, evalMock } = recording([7, 'prt:h1'])

    await expect(
      service.revokeSessionsAndBumpEpoch('a1', undefined, 'platform')
    ).resolves.toStrictEqual({ epoch: 7, revoked: ['h1'] })

    expect(evalMock.mock.calls[0]?.slice(2)).toStrictEqual([
      `spec:${sessionIndexKey('platform', 'a1', HMAC, undefined)}`,
      `spec:${tokenEpochKey('platform', 'a1', HMAC, undefined)}`,
      'spec',
      'prt:',
      'prp:',
      'psd:',
      String(TOKEN_EPOCH_RETENTION_SECONDS),
      ''
    ])
  })

  // Scenario: the script text. Expected: the epoch is advanced before any session is read or
  // removed. Why: a session write that read the old epoch is then refused by the create script or
  // is in the index this sweep reads; nothing in between survives both.
  it('advances the epoch before it reads the session index', () => {
    const advance = REVOKE_SESSIONS_AND_BUMP_LUA.indexOf("redis.call('INCR', KEYS[2])")
    const sweep = REVOKE_SESSIONS_AND_BUMP_LUA.indexOf("redis.call('SMEMBERS', KEYS[1])")

    expect(advance).toBeGreaterThan(-1)
    expect(sweep).toBeGreaterThan(advance)
  })

  // Scenario: a session to spare. Expected: its member, with the live prefix, is the sixth argument.
  it('names the session to keep by its live member', async () => {
    const { service, evalMock } = recording([2, 'rt:other'])

    await expect(
      service.revokeSessionsAndBumpEpoch('u1', 't1', 'dashboard', 'kept')
    ).resolves.toStrictEqual({ epoch: 2, revoked: ['other'] })

    expect(evalMock.mock.calls[0]?.at(-1)).toBe('rt:kept')
  })

  // Scenario: the script removed nothing and answers an empty list. Expected: no session is
  // reported. Why: splitting an empty string would report one session named by the bare prefix.
  it('reports no session when the script removed none', async () => {
    const { service } = recording([3, ''])

    await expect(
      service.revokeSessionsAndBumpEpoch('u1', 't1', 'dashboard')
    ).resolves.toStrictEqual({ epoch: 3, revoked: [] })
  })

  // Scenario: the script answers `{0}` because the session to keep is no longer indexed.
  // Expected: null, so the caller resolves the session again. Why: it may have been refreshed.
  it('answers null when the session to keep is no longer indexed', async () => {
    const { service } = recording([0])

    await expect(
      service.revokeSessionsAndBumpEpoch('u1', 't1', 'dashboard', 'kept')
    ).resolves.toBeNull()
  })

  // Scenario: the script text. Expected: the check for the kept member runs before the epoch is
  // advanced. Why: a script that answers "not indexed" must have written nothing.
  it('checks the session to keep before it advances the epoch', () => {
    const check = REVOKE_SESSIONS_AND_BUMP_LUA.indexOf("redis.call('SISMEMBER', KEYS[1], keep)")
    const advance = REVOKE_SESSIONS_AND_BUMP_LUA.indexOf("redis.call('INCR', KEYS[2])")

    expect(check).toBeGreaterThan(-1)
    expect(advance).toBeGreaterThan(check)
  })
})

describe('revokeSessionsAndBumpEpoch without the epoch', () => {
  // Scenario: the caller asks for the sessions only, after the epoch write was refused. Expected: the
  // script is given the index alone, so it can never touch the epoch key. Why: a Redis user that may
  // not write the epoch still has to be able to end the refresh tokens.
  it('hands the script the session index and no epoch key', async () => {
    const { service, evalMock } = recording([-1, 'rt:h1'])

    await expect(
      service.revokeSessionsAndBumpEpoch('u1', 't1', 'dashboard', undefined, false)
    ).resolves.toStrictEqual({ epoch: -1, revoked: ['h1'] })

    expect(evalMock.mock.calls[0]?.slice(1, 4)).toStrictEqual([
      1,
      `spec:${sessionIndexKey('dashboard', 'u1', HMAC, 't1')}`,
      'spec'
    ])
  })

  // Scenario: the script text. Expected: every use of the epoch key sits inside a guard on KEYS[2].
  it('touches the epoch only when the key was given', () => {
    const outside = REVOKE_SESSIONS_AND_BUMP_LUA.replace(/if KEYS\[2\] then[\s\S]*?\nend\n/, '')

    expect(REVOKE_SESSIONS_AND_BUMP_LUA).toContain('if KEYS[2] then')
    expect(outside).not.toContain('KEYS[2]')
  })
})
