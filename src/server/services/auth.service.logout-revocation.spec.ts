/**
 * AuthService.logout — what a refused revocation write does.
 *
 * Logout is a promise that the caller's credentials stop working. It writes three things that keep
 * that promise: the access-token blacklist entry, the refresh session and its rotation grace
 * pointer. When the store refuses one of them, answering success would claim a revocation that did
 * not happen, so every write is attempted and the first failure is raised after the rest have run.
 * Kept apart from `auth.service.spec.ts` because it is a separate responsibility and that file is
 * already over the size limit.
 */

import { createHash } from 'node:crypto'

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { removeStoredSession } from '../utils/remove-session'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { AccountStatusService } from './account-status.service'
import { AuthService } from './auth.service'
import { BruteForceService } from './brute-force.service'
import { OtpService } from './otp.service'
import { PasswordService } from './password.service'
import { SessionService } from './session.service'
import { TokenManagerService } from './token-manager.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

jest.mock('../utils/remove-session', () => ({ removeStoredSession: jest.fn() }))

const JWT_SECRET = 'test-jwt-secret-for-hmac-that-is-at-least-32-chars-long'
const HMAC_KEY = createHash('sha256')
  .update(`bymax-auth:hmac-key:v1:${JWT_SECRET}`, 'utf8')
  .digest('hex')

const RAW_REFRESH = 'raw-refresh-token'
const HASH = createHash('sha256').update(RAW_REFRESH).digest('hex')
const JTI = 'jti-under-test'

const mockRedis = {
  revokeFamily: jest.fn(),
  readSessionOwner: jest.fn(),
  set: jest.fn(),
  setRevocation: jest.fn(),
  del: jest.fn(),
  get: jest.fn(),
  smembers: jest.fn()
}
const mockTokenManager = { verifyIgnoringExpiry: jest.fn() }
const mockSessionService = {}
const mockHooks = { afterLogout: jest.fn(), onSessionsRevoked: jest.fn() }

const mockOptions = {
  jwt: { secret: JWT_SECRET, accessExpiresIn: '5m' },
  hmacKey: HMAC_KEY,
  previousHmacKeys: [],
  sessions: { enabled: true, defaultMaxSessions: 5, evictionStrategy: 'fifo' }
}
const FAMILY = '3f2b8c1e-9d4a-4f6b-8a2e-1c5d7e9f0a1b'

/** What a store under memory pressure answers to a write it refuses. */
const STORE_REFUSED = new Error('OOM command not allowed when used memory > maxmemory')
const OTHER_REFUSAL = new Error('READONLY You can not write against a read only replica')

/** Lets a fire-and-forget hook settle before the assertion reads it. */
async function flushMicrotasks(ticks = 4): Promise<void> {
  for (let i = 0; i < ticks; i += 1) await Promise.resolve()
}

/** The service over fresh mocks that accept every write. */
async function buildService(): Promise<AuthService> {
  jest.resetAllMocks()
  mockRedis.readSessionOwner.mockResolvedValue({ userId: 'user-1', tenantId: 'tenant-1' })
  mockRedis.setRevocation.mockResolvedValue(undefined)
  mockRedis.revokeFamily.mockResolvedValue({ sessionHashes: [] })
  mockRedis.del.mockResolvedValue(true)
  jest.mocked(removeStoredSession).mockResolvedValue(undefined)
  mockHooks.afterLogout.mockResolvedValue(undefined)
  mockTokenManager.verifyIgnoringExpiry.mockReturnValue({
    jti: JTI,
    sub: 'user-1',
    exp: Math.floor(Date.now() / 1000) + 900
  })

  const module = await Test.createTestingModule({
    providers: [
      AuthService,
      { provide: BYMAX_AUTH_OPTIONS, useValue: mockOptions },
      { provide: GUARDED_USER_REPOSITORY, useValue: {} },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: {} },
      hooksRefProvider(mockHooks),
      { provide: PasswordService, useValue: {} },
      { provide: TokenManagerService, useValue: mockTokenManager },
      { provide: BruteForceService, useValue: {} },
      { provide: AuthRedisService, useValue: mockRedis },
      { provide: OtpService, useValue: {} },
      { provide: SessionService, useValue: mockSessionService },
      { provide: AccountStatusService, useValue: {} }
    ]
  }).compile()
  return module.get(AuthService)
}

describe('AuthService.logout — refused revocation writes', () => {
  let service: AuthService

  beforeEach(async () => {
    service = await buildService()
  })

  /** Refuses the first write of the blacklist entry, and nothing else. */
  function refuseBlacklistOnce(): void {
    let refused = false
    mockRedis.setRevocation.mockImplementation(async (key: string) => {
      if (refused || !key.startsWith('rv:')) return
      refused = true
      throw STORE_REFUSED
    })
  }

  // Scenario: the entry that ends the session's access tokens is refused. Expected: logout rejects,
  // the refresh session is not deleted here and the marker keeps the family id. Why: the retry reads
  // it from the session however late it comes, or from the marker when the family removal took it.
  it('should keep the refresh session for the retry when the session entry is refused', async () => {
    mockRedis.readSessionOwner.mockResolvedValue({
      userId: 'user-1',
      tenantId: 'tenant-1',
      familyId: FAMILY
    })
    mockRedis.setRevocation.mockImplementation((key: string) =>
      key === `rvs:${FAMILY}` ? Promise.reject(STORE_REFUSED) : Promise.resolve(undefined)
    )

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    expect(mockRedis.setRevocation).toHaveBeenCalledWith(`rvs:${FAMILY}`, '1', 360)
    expect(mockRedis.del).not.toHaveBeenCalledWith(`rt:${HASH}`)
    const marker = expect.stringContaining(`"familyId":"${FAMILY}"`)
    expect(mockRedis.setRevocation).toHaveBeenCalledWith(expect.any(String), marker, 300)
  })

  // Scenario: the store refuses the blacklist write but serves everything else. Expected: logout
  // rejects with that refusal, and the refresh key, its grace pointer and the session index entry
  // are still removed. Why: answering success would tell the caller their access token no longer
  // works while it does, and stopping at the first failure would leave the long-lived refresh
  // session alive as well.
  it('should reject with the refusal and still remove the refresh session when the blacklist write is refused', async () => {
    mockRedis.setRevocation.mockRejectedValue(STORE_REFUSED)

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    expect(mockRedis.del).toHaveBeenCalledWith(`rt:${HASH}`)
    expect(mockRedis.del).toHaveBeenCalledWith(`rp:${HASH}`)
    expect(removeStoredSession).toHaveBeenCalledTimes(1)
  })

  // Scenario: the store refuses the refresh-key delete. Expected: logout rejects, and the
  // blacklist entry and the grace pointer were still attempted.
  it('should reject and still attempt the other writes when the refresh key delete is refused', async () => {
    mockRedis.del.mockImplementation((key: string) =>
      key === `rt:${HASH}` ? Promise.reject(STORE_REFUSED) : Promise.resolve(undefined)
    )

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    expect(mockRedis.setRevocation).toHaveBeenCalledWith(`rv:${JTI}`, '1', expect.any(Number))
    expect(mockRedis.del).toHaveBeenCalledWith(`rp:${HASH}`)
  })

  // Scenario: the store refuses the rotation grace pointer delete. Expected: logout rejects. Why:
  // a pointer left behind lets a rotated-away token mint a fresh session.
  it('should reject when the rotation grace pointer delete is refused', async () => {
    mockRedis.del.mockImplementation((key: string) =>
      key === `rp:${HASH}` ? Promise.reject(STORE_REFUSED) : Promise.resolve(undefined)
    )

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    expect(mockRedis.del).toHaveBeenCalledWith(`rt:${HASH}`)
  })

  // Scenario: more than one write is refused. Expected: the FIRST refusal is the one raised, in the
  // order the writes are made (blacklist, refresh key, grace pointer), so the error does not depend
  // on which of several failures happened to settle last.
  it('should raise the first refusal when several writes are refused', async () => {
    mockRedis.setRevocation.mockRejectedValue(STORE_REFUSED)
    mockRedis.del.mockRejectedValue(OTHER_REFUSAL)

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    expect(mockRedis.del).toHaveBeenCalledTimes(2)
  })

  // Scenario: the session is deleted and another write is refused. Expected: the revocation is
  // announced even though the logout did not complete. Why: the session is already gone.
  it('should announce the revoked session when another write is refused', async () => {
    mockRedis.setRevocation.mockRejectedValue(STORE_REFUSED)

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
    await flushMicrotasks()

    expect(mockHooks.onSessionsRevoked.mock.calls).toEqual([
      [
        {
          userId: 'user-1',
          tenantId: 'tenant-1',
          plane: 'dashboard',
          reason: 'logout',
          sessionIds: [HASH]
        }
      ]
    ])
    expect(mockHooks.afterLogout).not.toHaveBeenCalled()
  })

  // Scenario: the session delete is refused and the metadata removal, which deletes the same key,
  // does not delete the session either (it is refused, or it finds the session gone). Expected: no revocation is announced. Why: this call revoked no session.
  // The title takes a label, never the error: an error prints its stack, whose paths differ in the
  // mutation sandbox, and the run is then reported as having skipped the test.
  it.each([
    ['the store refuses it', (): unknown => STORE_REFUSED],
    ['the session is gone', (): unknown => new AuthException(AUTH_ERROR_CODES.SESSION_NOT_FOUND)]
  ])(
    'should announce no revocation when neither removal deletes the session (%s)',
    async (_label, refusal) => {
      mockRedis.del.mockImplementation((key: string) =>
        key === `rt:${HASH}` ? Promise.reject(STORE_REFUSED) : Promise.resolve(true)
      )
      jest.mocked(removeStoredSession).mockRejectedValue(refusal())

      await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
      await flushMicrotasks()

      expect(mockHooks.onSessionsRevoked).not.toHaveBeenCalled()
    }
  )

  // Scenario: a record that names no tenant, so no metadata removal runs, and the session delete is
  // refused. Expected: no revocation is announced.
  it('should announce no revocation when the delete is refused and no metadata removal runs', async () => {
    mockRedis.readSessionOwner.mockResolvedValue({ userId: 'user-1', tenantId: undefined })
    mockRedis.del.mockImplementation((key: string) =>
      key === `rt:${HASH}` ? Promise.reject(STORE_REFUSED) : Promise.resolve(true)
    )

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
    await flushMicrotasks()

    expect(removeStoredSession).not.toHaveBeenCalled()
    expect(mockHooks.onSessionsRevoked).not.toHaveBeenCalled()
  })

  // Scenario: the session delete is refused and the metadata removal then deletes the session.
  // Expected: the revocation is announced although the logout did not complete.
  it('should announce the session the metadata removal deleted after the delete was refused', async () => {
    mockRedis.del.mockImplementation((key: string) =>
      key === `rt:${HASH}` ? Promise.reject(STORE_REFUSED) : Promise.resolve(true)
    )

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
    await flushMicrotasks()

    expect(mockHooks.onSessionsRevoked.mock.calls).toEqual([
      [
        {
          userId: 'user-1',
          tenantId: 'tenant-1',
          plane: 'dashboard',
          reason: 'logout',
          sessionIds: [HASH]
        }
      ]
    ])
    expect(mockHooks.afterLogout).not.toHaveBeenCalled()
  })

  // Scenario: a completed logout, whether or not the delete reports a removed key. Expected: one
  // revocation event. Why: a delete applied with its reply lost leaves the retry removing nothing,
  // and a call that did remove the key must not announce twice.
  it.each([true, false])('should announce a completed logout once, removed=%s', async (removed) => {
    mockRedis.del.mockImplementation((key: string) =>
      Promise.resolve(key === `rt:${HASH}` ? removed : true)
    )

    await service.logout('access.jwt', RAW_REFRESH)
    await flushMicrotasks()

    expect(mockHooks.onSessionsRevoked).toHaveBeenCalledTimes(1)
  })

  // Scenario: a refused logout. Expected: the logout hook does not fire. Why: the hook announces a
  // completed logout, and this one did not complete.
  it('should not announce a logout that did not complete', async () => {
    mockRedis.setRevocation.mockRejectedValue(STORE_REFUSED)

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
    await flushMicrotasks()

    expect(mockHooks.afterLogout).not.toHaveBeenCalled()
  })

  // Scenario: the same logout again once the store accepts writes. Expected: it completes and
  // writes the blacklist entry. Why: a client that was told the logout failed has to be able to
  // retry it, and a retry is idempotent: deleting absent keys and re-setting the entry is harmless.
  it('should complete a retried logout once the store accepts writes again', async () => {
    refuseBlacklistOnce()
    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe('user-1')

    const blacklistWrites = mockRedis.setRevocation.mock.calls.filter(([key]) =>
      String(key).startsWith('rv:')
    )
    expect(blacklistWrites).toHaveLength(2)
    expect(mockRedis.setRevocation).toHaveBeenLastCalledWith(`rv:${JTI}`, '1', expect.any(Number))
  })

  /**
   * Makes the owner lookup answer by key: the live session `rt:` record and the retry marker `lp:`
   * are different keys, and a retry finds the first gone and the second present.
   */
  function ownerKnownBy(
    sessionOwner: { userId: string; tenantId: string | undefined },
    markerOwner: { userId: string; tenantId: string | undefined }
  ): void {
    mockRedis.readSessionOwner.mockImplementation(async (key: string) =>
      key.startsWith('rt:') ? sessionOwner : markerOwner
    )
  }

  const NO_OWNER = { userId: '', tenantId: undefined }
  const OWNER = { userId: 'user-1', tenantId: 'tenant-1' }

  // Scenario: the blacklist write is refused on the first attempt, which still deletes the refresh
  // session, and the retry finds no session to name an owner. Expected: the failed attempt fires no
  // hook and writes a marker naming the owner and tenant, under the plane's key and with a
  // lifetime of at least five minutes; the retry reads the marker, completes, removes it and fires
  // the hook once for that owner. Why: the retry completed the logout, and only the marker still
  // says whose it was.
  it('should announce the logout on the retry that completes it, for the owner the marker names', async () => {
    refuseBlacklistOnce()
    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
    await flushMicrotasks()

    expect(mockHooks.afterLogout).not.toHaveBeenCalled()
    expect(mockRedis.setRevocation).toHaveBeenCalledWith(
      `lp:${HASH}`,
      JSON.stringify({ userId: 'user-1', tenantId: 'tenant-1' }),
      300
    )

    ownerKnownBy(NO_OWNER, OWNER)
    mockRedis.del.mockResolvedValue(true)
    await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe('user-1')
    await flushMicrotasks()

    expect(mockRedis.del).toHaveBeenCalledWith(`lp:${HASH}`)
    expect(mockHooks.afterLogout).toHaveBeenCalledTimes(1)
    expect(mockHooks.afterLogout).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ plane: 'dashboard', userId: 'user-1', tenantId: 'tenant-1' })
    )
  })

  // Scenario: two attempts of one logout that both read the live session, a successful one that
  // finishes first and a failing one that writes its marker afterwards, then a retry. Expected: the
  // successful attempt announces, the failing one does not, and the retry claims the marker the
  // failing one left and announces again. Why: this pins the documented guarantee, which is
  // exactly-once for sequential retries and at-least-once when attempts of one logout run
  // concurrently; a change to it has to be a decision, not a surprise.
  it('should announce twice when a failed attempt that read the session early writes its marker late', async () => {
    await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe('user-1')
    await flushMicrotasks()
    expect(mockHooks.afterLogout).toHaveBeenCalledTimes(1)

    refuseBlacklistOnce()
    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
    expect(mockRedis.setRevocation).toHaveBeenCalledWith(`lp:${HASH}`, expect.any(String), 300)

    ownerKnownBy(NO_OWNER, OWNER)
    mockRedis.del.mockResolvedValue(true)
    await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe('user-1')
    await flushMicrotasks()

    expect(mockHooks.afterLogout).toHaveBeenCalledTimes(2)
  })

  // Scenario: a retry that finds the marker already removed, because another retry claimed it.
  // Expected: it completes and answers the owner, and fires nothing. Why: the removal is the claim,
  // and only the caller that removed the marker announces the logout.
  it('should not announce a logout whose marker another retry already claimed', async () => {
    ownerKnownBy(NO_OWNER, OWNER)
    mockRedis.del.mockResolvedValue(false)

    await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe('user-1')
    await flushMicrotasks()

    expect(mockHooks.afterLogout).not.toHaveBeenCalled()
  })

  // Scenario: the blacklist entry is refused, the session is deleted, and the retry finds only the
  // marker. Expected: the first call fails and the retry writes the entry of the token it presents.
  it('should write the refused blacklist entry on a retry that finds only the marker', async () => {
    refuseBlacklistOnce()
    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
    ownerKnownBy(NO_OWNER, OWNER)
    mockRedis.setRevocation.mockClear()

    await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe('user-1')

    expect(mockRedis.setRevocation).toHaveBeenCalledWith(`rv:${JTI}`, '1', expect.any(Number))
  })

  // Scenario: the same, with a retry whose access token does not verify. Expected: it succeeds and
  // writes no blacklist entry. Why: the marker names the owner and the sign-in, never the id of a
  // token, so a retry can only blacklist the token it presents.
  it('should succeed without the blacklist entry when the retry presents no usable token', async () => {
    refuseBlacklistOnce()
    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
    ownerKnownBy(NO_OWNER, OWNER)
    mockRedis.setRevocation.mockClear()
    mockTokenManager.verifyIgnoringExpiry.mockImplementation(() => {
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    })

    await expect(service.logout('', RAW_REFRESH)).resolves.toBe('user-1')

    expect(mockRedis.setRevocation).not.toHaveBeenCalledWith(
      expect.stringMatching(/^rv:/),
      '1',
      expect.any(Number)
    )
  })

  // Scenario: no session and no marker, a logout nothing had started. Expected: it completes,
  // answers the empty owner, fires nothing and does not touch the marker key. Why: nobody to name.
  it('should stay silent, and leave the marker key alone, when nothing names an owner', async () => {
    ownerKnownBy(NO_OWNER, NO_OWNER)

    await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe('')
    await flushMicrotasks()

    expect(mockHooks.afterLogout).not.toHaveBeenCalled()
    expect(mockRedis.del).not.toHaveBeenCalledWith(`lp:${HASH}`)
  })

  // Scenario: a logout whose session names no owner, so no index member can be removed. Expected:
  // the detail record `sd:{hash}` is deleted anyway, with the refresh key. Why: it is keyed by the
  // hash the caller presented, and left behind it keeps a session the listing would still show.
  it('should delete the session detail record when nothing names an owner', async () => {
    ownerKnownBy(NO_OWNER, NO_OWNER)

    await service.logout('access.jwt', RAW_REFRESH)

    expect(mockRedis.del).toHaveBeenCalledWith(`rt:${HASH}`)
    expect(mockRedis.del).toHaveBeenCalledWith(`sd:${HASH}`)
  })

  // Scenario: no owner is named and the store refuses the detail record delete. Expected: logout
  // rejects with the refusal. Why: answering success would leave a record the caller believes gone.
  it('should reject when the detail record delete is refused and nothing names an owner', async () => {
    ownerKnownBy(NO_OWNER, NO_OWNER)
    mockRedis.del.mockImplementation((key: string) =>
      key === `sd:${HASH}` ? Promise.reject(STORE_REFUSED) : Promise.resolve(true)
    )

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
  })

  // Scenario: a logout that needed no retry. Expected: the marker is written before the removals, the
  // hook fires once, and a marker left by an earlier failed attempt is removed. Why: the session
  // still existed (the earlier attempt could not delete it), so the owner came from the session and
  // the stale marker must not announce a second time later.
  it('should announce once from the session and clear any stale marker', async () => {
    await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe('user-1')
    await flushMicrotasks()

    expect(mockRedis.setRevocation).toHaveBeenCalledWith(`lp:${HASH}`, expect.any(String), 300)
    expect(mockRedis.del).toHaveBeenCalledWith(`lp:${HASH}`)
    expect(mockHooks.afterLogout).toHaveBeenCalledTimes(1)
  })

  // Scenario: the marker cannot be written while the logout is already failing. Expected: the caller
  // still gets the original refusal, not the marker's. Why: the marker is best effort; it must not
  // replace the error the client acts on.
  it('should raise the original refusal when the marker cannot be written', async () => {
    mockRedis.setRevocation.mockImplementation(async (key: string) => {
      if (key.startsWith('rv:')) throw STORE_REFUSED
      throw OTHER_REFUSAL
    })

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
  })

  // Scenario: the marker cannot be claimed once the logout has completed and the owner came from
  // the marker. Expected: the logout answers an error and announces nothing. Why: answering success
  // would keep the client from retrying, and the retry is what claims the marker and announces.
  it('should answer an error and announce nothing when the marker cannot be claimed', async () => {
    ownerKnownBy(NO_OWNER, OWNER)
    mockRedis.del.mockImplementation(async (key: string) => {
      if (key.startsWith('lp:')) throw STORE_REFUSED
      return true
    })

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBeInstanceOf(AuthException)
    await flushMicrotasks()

    expect(mockHooks.afterLogout).not.toHaveBeenCalled()
  })

  describe('a stale marker the store refuses to remove, with the owner from the session', () => {
    beforeEach(() => {
      ownerKnownBy(OWNER, NO_OWNER)
      mockRedis.del.mockImplementation(async (key: string) => {
        if (key.startsWith('lp:')) throw STORE_REFUSED
        return true
      })
    })

    // Scenario: a second read shows no marker is left. Expected: the logout completes and announces.
    it('should announce when a second read shows no marker is left', async () => {
      mockRedis.get.mockResolvedValue(null)

      await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe('user-1')
      await flushMicrotasks()

      expect(mockHooks.afterLogout).toHaveBeenCalledTimes(1)
    })

    // Scenario: a second read still finds the marker. Expected: the logout answers an error and
    // announces nothing. Why: the retry claims the marker and announces once; announcing now would
    // announce the same logout twice.
    it('should answer an error and announce nothing when the marker is still there', async () => {
      mockRedis.get.mockResolvedValue('{"userId":"x"}')

      await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBeInstanceOf(AuthException)
      await flushMicrotasks()

      expect(mockHooks.afterLogout).not.toHaveBeenCalled()
    })

    // Scenario: the second read is refused too. Expected: the owner is recorded again for the retry
    // and the logout answers an error without announcing.
    it('should record the owner again and answer an error when the second read fails', async () => {
      mockRedis.get.mockRejectedValue(STORE_REFUSED)

      await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBeInstanceOf(AuthException)
      await flushMicrotasks()

      expect(mockRedis.setRevocation).toHaveBeenCalledWith(
        expect.stringMatching(/^lp:/),
        expect.stringContaining('"userId"'),
        expect.any(Number)
      )
      expect(mockHooks.afterLogout).not.toHaveBeenCalled()
    })
  })

  // Scenario: a marker kept for a retry that fails again. Expected: it is not written a second time
  // from the marker path. Why: the marker is written from the session record only; a retry that has
  // only the marker leaves the existing one to expire.
  it('should not rewrite the marker when a retry that found only the marker fails again', async () => {
    ownerKnownBy(NO_OWNER, OWNER)
    mockRedis.setRevocation.mockRejectedValue(STORE_REFUSED)

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    expect(mockRedis.setRevocation).not.toHaveBeenCalledWith(
      `lp:${HASH}`,
      expect.anything(),
      expect.anything()
    )
  })

  // Scenario: the access token cannot be verified (absent, malformed, signed by another secret).
  // Expected: no blacklist write is attempted and logout still completes. Why: that is not a store
  // failure; there is nothing to blacklist, and the refresh session is revoked either way.
  it('should still complete when the access token cannot be verified', async () => {
    mockTokenManager.verifyIgnoringExpiry.mockImplementation(() => {
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    })

    await expect(service.logout('garbage', RAW_REFRESH)).resolves.toBe('user-1')

    expect(mockRedis.setRevocation.mock.calls.map(([key]) => key)).toEqual([`lp:${HASH}`])
    expect(mockRedis.del).toHaveBeenCalledWith(`rt:${HASH}`)
    expect(mockRedis.del).toHaveBeenCalledWith(`rp:${HASH}`)
  })

  // Scenario: the store cannot answer the read that names the session's owner. Expected: logout
  // rejects before any write. Why: with no owner there is nothing safe to revoke, and reads stay
  // fail-closed.
  it('should reject before any write when the owner cannot be read', async () => {
    mockRedis.readSessionOwner.mockRejectedValue(STORE_REFUSED)

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    expect(mockRedis.setRevocation).not.toHaveBeenCalled()
    expect(mockRedis.del).not.toHaveBeenCalled()
  })

  // Scenario: every revocation write succeeds but the session-index cleanup is refused. Expected:
  // logout completes and warns. Why: the credentials are already dead; the index only feeds the
  // sessions list, and that behaviour is unchanged.
  it('should still complete when only the session index cleanup is refused', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.mocked(removeStoredSession).mockRejectedValue(STORE_REFUSED)

    await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe('user-1')

    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe('AuthService.logout — a refresh token that has already rotated', () => {
  const SUCCESSOR = 'b'.repeat(64)
  const RECORDLESS = 'a'.repeat(64)
  let service: AuthService

  beforeEach(async () => {
    service = await buildService()
    mockRedis.readSessionOwner.mockImplementation(async (key: string) =>
      key === `rt:${SUCCESSOR}`
        ? { userId: 'user-1', tenantId: 'tenant-1' }
        : { userId: '', tenantId: undefined }
    )
    mockRedis.get.mockImplementation(async (key: string) => (key === `cf:${HASH}` ? FAMILY : null))
    mockRedis.smembers.mockImplementation(async (key: string) =>
      key === `fam:${FAMILY}` ? [RECORDLESS, SUCCESSOR] : []
    )
    mockRedis.revokeFamily.mockResolvedValue({ sessionHashes: [SUCCESSOR] })
  })

  // Scenario: the client rotated, then logs out with the token it had before. Expected: the
  // sign-in the consumed marker names is ended, access tokens included, and announced as a logout.
  // Why: the token no longer names a live session, and its successor would otherwise stay live.
  it('should end the sign-in the rotated token belongs to', async () => {
    await service.logout('access.token', RAW_REFRESH)
    await flushMicrotasks()

    expect(mockRedis.revokeFamily).toHaveBeenCalledWith(FAMILY, 'dashboard')
    expect(mockRedis.setRevocation).toHaveBeenCalledWith(`rvs:${FAMILY}`, '1', 360)
    expect(mockHooks.afterLogout).toHaveBeenCalledTimes(1)
    const told = mockHooks.onSessionsRevoked.mock.calls.map(([event]) => [
      event.reason,
      event.sessionIds
    ])
    expect(told).toEqual([
      ['logout', [SUCCESSOR]],
      ['logout', [HASH]]
    ])
  })

  // Scenario: no member of the family names an account. Expected: the family and its entry are
  // still written, and nothing is announced. Why: the consumed marker alone names the sign-in.
  it('should end the sign-in when no account can be read from it', async () => {
    mockRedis.smembers.mockResolvedValue([])
    mockRedis.revokeFamily.mockResolvedValue({ sessionHashes: [] })

    await service.logout('access.token', RAW_REFRESH)
    await flushMicrotasks()

    expect(mockRedis.revokeFamily).toHaveBeenCalledWith(FAMILY, 'dashboard')
    expect(mockRedis.setRevocation).toHaveBeenCalledWith(`rvs:${FAMILY}`, '1', 360)
    expect(mockHooks.afterLogout).not.toHaveBeenCalled()
    expect(mockRedis.setRevocation).not.toHaveBeenCalledWith(
      `lp:${HASH}`,
      expect.anything(),
      expect.anything()
    )
  })

  // Scenario: every read answers and no member listed has a live record. Expected: the family is
  // removed and nothing is announced. Why: no session exists, so there is nothing to report.
  it('should end a family with no live member and announce nothing', async () => {
    mockRedis.smembers.mockResolvedValue([SUCCESSOR])
    mockRedis.readSessionOwner.mockResolvedValue({ userId: '', tenantId: undefined })
    mockRedis.revokeFamily.mockResolvedValue({ sessionHashes: [SUCCESSOR] })

    await service.logout('access.token', RAW_REFRESH)
    await flushMicrotasks()

    expect(mockRedis.readSessionOwner).toHaveBeenCalledWith(`rt:${SUCCESSOR}`)
    expect(mockRedis.revokeFamily).toHaveBeenCalledWith(FAMILY, 'dashboard')
    expect(mockHooks.afterLogout).not.toHaveBeenCalled()
  })

  // Scenario: the removal of the family is refused. Expected: the logout rejects, and the marker
  // records the account under the presented token. Why: the repeat has to be able to finish it.
  it('should reject and keep what a repeat reads when the family removal is refused', async () => {
    mockRedis.revokeFamily.mockRejectedValue(STORE_REFUSED)

    await expect(service.logout('access.token', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    expect(mockRedis.setRevocation).toHaveBeenCalledWith(
      `lp:${HASH}`,
      expect.stringContaining(FAMILY),
      300
    )
  })

  // Scenario: a token nothing traces. Expected: no family is touched. Why: the control for the
  // rows above — an unknown or expired token ends nobody's sign-in.
  it('should end no sign-in for a token with no consumed marker', async () => {
    mockRedis.get.mockResolvedValue(null)

    await service.logout('access.token', RAW_REFRESH)

    expect(mockRedis.revokeFamily).not.toHaveBeenCalled()
    expect(mockRedis.smembers).not.toHaveBeenCalled()
  })

  // Scenario: the store refuses one of the reads that name the sign-in. Expected: the logout
  // rejects with that refusal, writes the entry of the presented access token, removes the grace
  // pointer, writes the session entry when the family id was read, and leaves the sign-in. Why:
  // success would tell the client the sign-in ended, and only the sign-in can name its owner.
  it.each([
    ['consumed marker', 'get', 0],
    ['family', 'smembers', 1],
    ['member record', 'readSessionOwner', 1]
  ] as const)(
    'should still write what it can when the %s read is refused',
    async (_, call, ends) => {
      const answer = mockRedis.readSessionOwner.getMockImplementation()
      mockRedis[call].mockImplementation(async (key: string) => {
        if (call !== 'readSessionOwner' || key === `rt:${SUCCESSOR}`) throw STORE_REFUSED
        return answer?.(key)
      })
      if (call === 'readSessionOwner') {
        mockRedis.smembers.mockResolvedValue([SUCCESSOR])
      }

      await expect(service.logout('access.token', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
      await flushMicrotasks()

      // Every write of the attempt, so one that removes the sign-in cannot be added unnoticed.
      const written = mockRedis.setRevocation.mock.calls.map(([key]) => key)
      expect(written).toEqual([`rv:${JTI}`, ...(ends === 1 ? [`rvs:${FAMILY}`] : [])])
      const deleted = mockRedis.del.mock.calls.map(([key]) => key)
      expect(deleted.sort()).toEqual([`rp:${HASH}`, `rt:${HASH}`, `sd:${HASH}`])
      expect(mockRedis.revokeFamily).not.toHaveBeenCalled()
      expect(mockHooks.afterLogout).not.toHaveBeenCalled()
    }
  )

  // Scenario: one of those reads fails once and the client repeats. Expected: the repeat ends the
  // sign-in and announces the logout once. Why: an attempt that cannot name the owner must leave
  // what the repeat names it from, or the host is never told the sign-in ended.
  it.each([
    ['consumed marker', 'get'],
    ['family', 'smembers'],
    ['member record', 'readSessionOwner']
  ] as const)('should announce once on the repeat after a failed %s read', async (_, call) => {
    const answer = mockRedis.readSessionOwner.getMockImplementation()
    mockRedis.smembers.mockResolvedValue([SUCCESSOR])
    const read = mockRedis[call].getMockImplementation()
    let failed = false
    mockRedis[call].mockImplementation(async (key: string) => {
      const names = call !== 'readSessionOwner' || key === `rt:${SUCCESSOR}`
      if (names && !failed) {
        failed = true
        throw STORE_REFUSED
      }
      return call === 'readSessionOwner' ? answer?.(key) : read?.(key)
    })

    await expect(service.logout('access.token', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
    await service.logout('access.token', RAW_REFRESH)
    await flushMicrotasks()

    expect(mockRedis.revokeFamily).toHaveBeenCalledTimes(1)
    expect(mockHooks.afterLogout).toHaveBeenCalledTimes(1)
  })
})
