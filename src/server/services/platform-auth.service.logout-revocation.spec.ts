/**
 * PlatformAuthService.logout — what a refused revocation write does.
 *
 * Logout is a promise that the administrator's credentials stop working. It writes the access-token
 * blacklist entry, the refresh session and its rotation grace pointer, and prunes the session index.
 * When the store refuses a write, answering success would claim a revocation that did not happen,
 * so every write is attempted and the first failure is raised after the rest have run. Kept apart
 * from `platform-auth.service.spec.ts` because it is a separate responsibility.
 */

import { createHash } from 'node:crypto'

import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_PLATFORM_USER_REPOSITORY
} from '../bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { BruteForceService } from './brute-force.service'
import { PasswordService } from './password.service'
import { PlatformAuthService } from './platform-auth.service'
import { TokenManagerService } from './token-manager.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const JWT_SECRET = 'test-jwt-secret-for-hmac-that-is-at-least-32-chars-long'
const HMAC_KEY = createHash('sha256')
  .update(`bymax-auth:hmac-key:v1:${JWT_SECRET}`, 'utf8')
  .digest('hex')

const RAW_REFRESH = 'raw-platform-refresh-token'
const HASH = createHash('sha256').update(RAW_REFRESH).digest('hex')
const JTI = 'platform-jti-under-test'
const ADMIN_ID = 'admin-1'

const mockRedis = {
  revokeFamily: jest.fn(),
  readSessionOwner: jest.fn(),
  set: jest.fn(),
  setRevocation: jest.fn(),
  del: jest.fn(),
  get: jest.fn(),
  smembers: jest.fn(),
  srem: jest.fn()
}
const mockTokenManager = { verifyPlatformIgnoringExpiry: jest.fn() }
const mockHooks = { afterPlatformLogout: jest.fn() }

const mockOptions = {
  jwt: { secret: JWT_SECRET, accessExpiresIn: '5m' },
  hmacKey: HMAC_KEY,
  previousHmacKeys: []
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
async function buildService(): Promise<PlatformAuthService> {
  jest.resetAllMocks()
  mockRedis.readSessionOwner.mockResolvedValue({ userId: ADMIN_ID, tenantId: undefined })
  mockRedis.setRevocation.mockResolvedValue(undefined)
  mockRedis.revokeFamily.mockResolvedValue({ sessionHashes: [] })
  mockRedis.del.mockResolvedValue(undefined)
  mockRedis.srem.mockResolvedValue(1)
  mockHooks.afterPlatformLogout.mockResolvedValue(undefined)
  mockTokenManager.verifyPlatformIgnoringExpiry.mockReturnValue({
    jti: JTI,
    sub: ADMIN_ID,
    exp: Math.floor(Date.now() / 1000) + 900
  })

  const module = await Test.createTestingModule({
    providers: [
      PlatformAuthService,
      { provide: BYMAX_AUTH_OPTIONS, useValue: mockOptions },
      { provide: GUARDED_PLATFORM_USER_REPOSITORY, useValue: {} },
      { provide: PasswordService, useValue: {} },
      { provide: TokenManagerService, useValue: mockTokenManager },
      { provide: BruteForceService, useValue: {} },
      { provide: AuthRedisService, useValue: mockRedis },
      hooksRefProvider(mockHooks)
    ]
  }).compile()
  return module.get(PlatformAuthService)
}

describe('PlatformAuthService.logout — refused revocation writes', () => {
  let service: PlatformAuthService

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
      userId: ADMIN_ID,
      tenantId: undefined,
      familyId: FAMILY
    })
    mockRedis.setRevocation.mockImplementation((key: string) =>
      key === `prvs:${FAMILY}` ? Promise.reject(STORE_REFUSED) : Promise.resolve(undefined)
    )

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    expect(mockRedis.setRevocation).toHaveBeenCalledWith(`prvs:${FAMILY}`, '1', 360)
    expect(mockRedis.del).not.toHaveBeenCalledWith(`prt:${HASH}`)
    const marker = expect.stringContaining(`"familyId":"${FAMILY}"`)
    expect(mockRedis.setRevocation).toHaveBeenCalledWith(expect.any(String), marker, 300)
  })

  // Scenario: the store refuses the blacklist write but serves everything else. Expected: logout
  // rejects with that refusal, and the refresh key, its grace pointer, the index entries and the
  // session detail are still removed. Why: answering success would tell the administrator their
  // access token no longer works while it does, and stopping at the first failure would leave the
  // seven-day refresh session of the highest-privilege identity alive as well.
  it('should reject with the refusal and still remove the refresh session when the blacklist write is refused', async () => {
    mockRedis.setRevocation.mockRejectedValue(STORE_REFUSED)

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    expect(mockRedis.del).toHaveBeenCalledWith(`prt:${HASH}`)
    expect(mockRedis.del).toHaveBeenCalledWith(`prp:${HASH}`)
    expect(mockRedis.del).toHaveBeenCalledWith(`psd:${HASH}`)
    expect(mockRedis.srem).toHaveBeenCalledTimes(2)
  })

  // Scenario: the store refuses the refresh-key delete. Expected: logout rejects, the blacklist
  // entry and the grace pointer were still attempted, and nothing that points at the refresh key is
  // pruned: its index member stays and its session detail stays. Why: the credential is still live,
  // and the revoke-all sweep ends only the sessions the index names, so a member dropped while its
  // credential survives is a session "sign out everywhere" can no longer reach.
  it('should reject, attempt the other credential writes, and keep the index member of the refresh key it could not delete', async () => {
    mockRedis.del.mockImplementation((key: string) =>
      key === `prt:${HASH}` ? Promise.reject(STORE_REFUSED) : Promise.resolve(undefined)
    )

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    expect(mockRedis.setRevocation).toHaveBeenCalledWith(`rv:${JTI}`, '1', expect.any(Number))
    expect(mockRedis.del).toHaveBeenCalledWith(`prp:${HASH}`)
    expect(mockRedis.srem).not.toHaveBeenCalledWith(expect.any(String), `prt:${HASH}`)
    expect(mockRedis.del).not.toHaveBeenCalledWith(`psd:${HASH}`)
    expect(mockRedis.srem).toHaveBeenCalledWith(expect.any(String), `prp:${HASH}`)
  })

  // Scenario: the store refuses the rotation grace pointer delete. Expected: logout rejects, the
  // grace pointer's index member stays (it is still live, and a grace hit mints a fresh session), and
  // the refresh key's own delete, prune and session detail still run.
  it('should reject and keep the index member of the grace pointer it could not delete', async () => {
    mockRedis.del.mockImplementation((key: string) =>
      key === `prp:${HASH}` ? Promise.reject(STORE_REFUSED) : Promise.resolve(undefined)
    )

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    expect(mockRedis.srem).not.toHaveBeenCalledWith(expect.any(String), `prp:${HASH}`)
    expect(mockRedis.del).toHaveBeenCalledWith(`prt:${HASH}`)
    expect(mockRedis.srem).toHaveBeenCalledWith(expect.any(String), `prt:${HASH}`)
    expect(mockRedis.del).toHaveBeenCalledWith(`psd:${HASH}`)
  })

  // Scenario: the store refuses an index prune. Expected: logout rejects after attempting the rest.
  it('should reject and still attempt the session detail delete when an index prune is refused', async () => {
    mockRedis.srem.mockRejectedValue(STORE_REFUSED)

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    expect(mockRedis.srem).toHaveBeenCalledTimes(2)
    expect(mockRedis.del).toHaveBeenCalledWith(`psd:${HASH}`)
  })

  // Scenario: more than one write is refused. Expected: the FIRST refusal is the one raised, in the
  // order the writes are made, so the error does not depend on which failure settled last.
  it('should raise the first refusal when several writes are refused', async () => {
    mockRedis.setRevocation.mockRejectedValue(STORE_REFUSED)
    mockRedis.del.mockRejectedValue(OTHER_REFUSAL)

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    // The refresh key and the grace pointer; with both refused, nothing that follows from them runs.
    expect(mockRedis.del).toHaveBeenCalledTimes(2)
  })

  // Scenario: a refused logout. Expected: the logout hook does not fire, because that logout did
  // not complete.
  it('should not announce a logout that did not complete', async () => {
    mockRedis.setRevocation.mockRejectedValue(STORE_REFUSED)

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
    await flushMicrotasks()

    expect(mockHooks.afterPlatformLogout).not.toHaveBeenCalled()
  })

  // Scenario: the same logout again once the store accepts writes. Expected: it completes and
  // writes the blacklist entry; a retry is idempotent.
  it('should complete a retried logout once the store accepts writes again', async () => {
    refuseBlacklistOnce()
    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe(ADMIN_ID)

    const blacklistWrites = mockRedis.setRevocation.mock.calls.filter(([key]) =>
      String(key).startsWith('rv:')
    )
    expect(blacklistWrites).toHaveLength(2)
    expect(mockRedis.setRevocation).toHaveBeenLastCalledWith(`rv:${JTI}`, '1', expect.any(Number))
  })

  /** Makes the owner lookup answer by key: the live `prt:` record and the retry marker `plp:`. */
  function ownerKnownBy(sessionOwner: string, markerOwner: string): void {
    mockRedis.readSessionOwner.mockImplementation(async (key: string) => ({
      userId: key.startsWith('prt:') ? sessionOwner : markerOwner,
      tenantId: undefined
    }))
  }

  // Scenario: the blacklist write is refused on the first attempt, which still deletes the refresh
  // session, and the retry finds no session to name an owner. Expected: the failed attempt fires no
  // hook and writes a marker naming the administrator under the platform key with a lifetime of at
  // least five minutes; the retry reads the marker, completes, removes it and fires the hook once.
  // Why: only the marker still says whose logout it was.
  it('should announce the logout on the retry that completes it, for the owner the marker names', async () => {
    refuseBlacklistOnce()
    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
    await flushMicrotasks()

    expect(mockHooks.afterPlatformLogout).not.toHaveBeenCalled()
    expect(mockRedis.setRevocation).toHaveBeenCalledWith(
      `plp:${HASH}`,
      JSON.stringify({ userId: ADMIN_ID }),
      300
    )

    ownerKnownBy('', ADMIN_ID)
    mockRedis.del.mockResolvedValue(true)
    await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe(ADMIN_ID)
    await flushMicrotasks()

    expect(mockRedis.del).toHaveBeenCalledWith(`plp:${HASH}`)
    expect(mockHooks.afterPlatformLogout).toHaveBeenCalledTimes(1)
    expect(mockHooks.afterPlatformLogout).toHaveBeenCalledWith(
      ADMIN_ID,
      expect.objectContaining({ plane: 'platform', userId: ADMIN_ID })
    )
  })

  // Scenario: two attempts of one logout that both read the live session, a successful one that
  // finishes first and a failing one that writes its marker afterwards, then a retry. Expected: the
  // retry claims the marker the failing attempt left and announces a second time. Why: this pins
  // the documented guarantee, exactly-once for sequential retries and at-least-once when attempts
  // of one logout run concurrently.
  it('should announce twice when a failed attempt that read the session early writes its marker late', async () => {
    await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe(ADMIN_ID)
    await flushMicrotasks()
    expect(mockHooks.afterPlatformLogout).toHaveBeenCalledTimes(1)

    refuseBlacklistOnce()
    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
    expect(mockRedis.setRevocation).toHaveBeenCalledWith(`plp:${HASH}`, expect.any(String), 300)

    ownerKnownBy('', ADMIN_ID)
    mockRedis.del.mockResolvedValue(true)
    await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe(ADMIN_ID)
    await flushMicrotasks()

    expect(mockHooks.afterPlatformLogout).toHaveBeenCalledTimes(2)
  })

  // Scenario: a retry that finds the marker already removed by another retry. Expected: it completes
  // and fires nothing; only the caller that removed the marker announces.
  it('should not announce a logout whose marker another retry already claimed', async () => {
    ownerKnownBy('', ADMIN_ID)
    mockRedis.del.mockResolvedValue(false)

    await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe(ADMIN_ID)
    await flushMicrotasks()

    expect(mockHooks.afterPlatformLogout).not.toHaveBeenCalled()
  })

  // Scenario: the blacklist entry is refused, the session is deleted, and the retry finds only the
  // marker. Expected: the first call fails and the retry writes the entry of the token it presents.
  it('should write the refused blacklist entry on a retry that finds only the marker', async () => {
    refuseBlacklistOnce()
    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
    ownerKnownBy('', ADMIN_ID)
    mockRedis.setRevocation.mockClear()

    await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe(ADMIN_ID)

    expect(mockRedis.setRevocation).toHaveBeenCalledWith(`rv:${JTI}`, '1', expect.any(Number))
  })

  // Scenario: the same, with a retry whose access token does not verify. Expected: it succeeds and
  // writes no blacklist entry. Why: the marker names the owner and the sign-in, never the id of a
  // token, so a retry can only blacklist the token it presents.
  it('should succeed without the blacklist entry when the retry presents no usable token', async () => {
    refuseBlacklistOnce()
    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
    ownerKnownBy('', ADMIN_ID)
    mockRedis.setRevocation.mockClear()
    mockTokenManager.verifyPlatformIgnoringExpiry.mockImplementation(() => {
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    })

    await expect(service.logout('', RAW_REFRESH)).resolves.toBe(ADMIN_ID)

    expect(mockRedis.setRevocation).not.toHaveBeenCalledWith(
      expect.stringMatching(/^rv:/),
      '1',
      expect.any(Number)
    )
  })

  // Scenario: no session and no marker. Expected: silent, and the marker key is left alone.
  it('should stay silent, and leave the marker key alone, when nothing names an owner', async () => {
    ownerKnownBy('', '')

    await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe('')
    await flushMicrotasks()

    expect(mockHooks.afterPlatformLogout).not.toHaveBeenCalled()
    expect(mockRedis.del).not.toHaveBeenCalledWith(`plp:${HASH}`)
  })

  // Scenario: a logout that needed no retry. Expected: no marker is written, the hook fires once, and
  // a stale marker is removed so it cannot announce a second time.
  it('should announce once from the session and clear any stale marker', async () => {
    await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe(ADMIN_ID)
    await flushMicrotasks()

    expect(mockRedis.setRevocation).toHaveBeenCalledWith(`plp:${HASH}`, expect.any(String), 300)
    expect(mockRedis.del).toHaveBeenCalledWith(`plp:${HASH}`)
    expect(mockHooks.afterPlatformLogout).toHaveBeenCalledTimes(1)
  })

  // Scenario: the marker cannot be written while the logout is already failing. Expected: the caller
  // still gets the original refusal.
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
    ownerKnownBy('', ADMIN_ID)
    mockRedis.del.mockImplementation(async (key: string) => {
      if (key.startsWith('plp:')) throw STORE_REFUSED
      return true
    })

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBeInstanceOf(AuthException)
    await flushMicrotasks()

    expect(mockHooks.afterPlatformLogout).not.toHaveBeenCalled()
  })

  describe('a stale marker the store refuses to remove, with the owner from the session', () => {
    beforeEach(() => {
      ownerKnownBy(ADMIN_ID, '')
      mockRedis.del.mockImplementation(async (key: string) => {
        if (key.startsWith('plp:')) throw STORE_REFUSED
        return true
      })
    })

    // Scenario: a second read shows no marker is left. Expected: the logout completes and announces.
    it('should announce when a second read shows no marker is left', async () => {
      mockRedis.get.mockResolvedValue(null)

      await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe(ADMIN_ID)
      await flushMicrotasks()

      expect(mockHooks.afterPlatformLogout).toHaveBeenCalledTimes(1)
    })

    // Scenario: a second read still finds the marker. Expected: the logout answers an error and
    // announces nothing. Why: the retry claims the marker and announces once; announcing now would
    // announce the same logout twice.
    it('should answer an error and announce nothing when the marker is still there', async () => {
      mockRedis.get.mockResolvedValue('{"userId":"x"}')

      await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBeInstanceOf(AuthException)
      await flushMicrotasks()

      expect(mockHooks.afterPlatformLogout).not.toHaveBeenCalled()
    })

    // Scenario: the second read is refused too. Expected: the owner is recorded again for the retry
    // and the logout answers an error without announcing.
    it('should record the owner again and answer an error when the second read fails', async () => {
      mockRedis.get.mockRejectedValue(STORE_REFUSED)

      await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBeInstanceOf(AuthException)
      await flushMicrotasks()

      expect(mockRedis.setRevocation).toHaveBeenCalledWith(
        expect.stringMatching(/^plp:/),
        expect.stringContaining('"userId"'),
        expect.any(Number)
      )
      expect(mockHooks.afterPlatformLogout).not.toHaveBeenCalled()
    })
  })

  // Scenario: a retry that found only the marker fails again. Expected: the marker is not rewritten;
  // it is written from the session record only, and the existing one is left to expire.
  it('should not rewrite the marker when a retry that found only the marker fails again', async () => {
    ownerKnownBy('', ADMIN_ID)
    mockRedis.setRevocation.mockRejectedValue(STORE_REFUSED)

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    expect(mockRedis.setRevocation).not.toHaveBeenCalledWith(
      `plp:${HASH}`,
      expect.anything(),
      expect.anything()
    )
  })

  // Scenario: the access token cannot be verified. Expected: no blacklist write, and logout still
  // completes. Why: that is not a store failure, and the refresh session is revoked either way.
  it('should still complete when the access token cannot be verified', async () => {
    mockTokenManager.verifyPlatformIgnoringExpiry.mockImplementation(() => {
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    })

    await expect(service.logout('garbage', RAW_REFRESH)).resolves.toBe(ADMIN_ID)

    expect(mockRedis.setRevocation.mock.calls.map(([key]) => key)).toEqual([`plp:${HASH}`])
    expect(mockRedis.del).toHaveBeenCalledWith(`prt:${HASH}`)
  })

  // Scenario: the store cannot answer the read that names the session's owner. Expected: logout
  // rejects before any write; reads stay fail-closed.
  it('should reject before any write when the owner cannot be read', async () => {
    mockRedis.readSessionOwner.mockRejectedValue(STORE_REFUSED)

    await expect(service.logout('access.jwt', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    expect(mockRedis.setRevocation).not.toHaveBeenCalled()
    expect(mockRedis.del).not.toHaveBeenCalled()
    expect(mockRedis.srem).not.toHaveBeenCalled()
  })

  // Scenario: a session that is already gone (no owner on record). Expected: logout completes and
  // prunes no index, as before.
  it('should complete without pruning an index when no session names an owner', async () => {
    mockRedis.readSessionOwner.mockResolvedValue({ userId: '', tenantId: undefined })

    await expect(service.logout('access.jwt', RAW_REFRESH)).resolves.toBe('')

    expect(mockRedis.srem).not.toHaveBeenCalled()
  })
})

describe('PlatformAuthService.logout — a refresh token that has already rotated', () => {
  const SUCCESSOR = 'b'.repeat(64)
  const RECORDLESS = 'a'.repeat(64)
  let service: PlatformAuthService

  beforeEach(async () => {
    service = await buildService()
    mockRedis.readSessionOwner.mockImplementation(async (key: string) =>
      key === `prt:${SUCCESSOR}`
        ? { userId: ADMIN_ID, tenantId: undefined }
        : { userId: '', tenantId: undefined }
    )
    mockRedis.get.mockImplementation(async (key: string) => (key === `pcf:${HASH}` ? FAMILY : null))
    mockRedis.smembers.mockImplementation(async (key: string) =>
      key === `pfam:${FAMILY}` ? [RECORDLESS, SUCCESSOR] : []
    )
    mockRedis.revokeFamily.mockResolvedValue({ sessionHashes: [SUCCESSOR] })
  })

  // Scenario: the client rotated, then logs out with the token it had before. Expected: the
  // sign-in the consumed marker names is ended, access tokens included, and announced as a logout.
  // Why: the token no longer names a live session, and its successor would otherwise stay live.
  it('should end the sign-in the rotated token belongs to', async () => {
    await service.logout('access.token', RAW_REFRESH)
    await flushMicrotasks()

    expect(mockRedis.revokeFamily).toHaveBeenCalledWith(FAMILY, 'platform')
    expect(mockRedis.setRevocation).toHaveBeenCalledWith(`prvs:${FAMILY}`, '1', 360)
    expect(mockHooks.afterPlatformLogout).toHaveBeenCalledTimes(1)
  })

  // Scenario: no member of the family names an account. Expected: the family and its entry are
  // still written, and nothing is announced. Why: the consumed marker alone names the sign-in.
  it('should end the sign-in when no account can be read from it', async () => {
    mockRedis.smembers.mockResolvedValue([])
    mockRedis.revokeFamily.mockResolvedValue({ sessionHashes: [] })

    await service.logout('access.token', RAW_REFRESH)
    await flushMicrotasks()

    expect(mockRedis.revokeFamily).toHaveBeenCalledWith(FAMILY, 'platform')
    expect(mockRedis.setRevocation).toHaveBeenCalledWith(`prvs:${FAMILY}`, '1', 360)
    expect(mockHooks.afterPlatformLogout).not.toHaveBeenCalled()
    expect(mockRedis.setRevocation).not.toHaveBeenCalledWith(
      `plp:${HASH}`,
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

    expect(mockRedis.readSessionOwner).toHaveBeenCalledWith(`prt:${SUCCESSOR}`)
    expect(mockRedis.revokeFamily).toHaveBeenCalledWith(FAMILY, 'platform')
    expect(mockHooks.afterPlatformLogout).not.toHaveBeenCalled()
  })

  // Scenario: the removal of the family is refused. Expected: the logout rejects, and the marker
  // records the account under the presented token. Why: the repeat has to be able to finish it.
  it('should reject and keep what a repeat reads when the family removal is refused', async () => {
    mockRedis.revokeFamily.mockRejectedValue(STORE_REFUSED)

    await expect(service.logout('access.token', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)

    expect(mockRedis.setRevocation).toHaveBeenCalledWith(
      `plp:${HASH}`,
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
        if (call !== 'readSessionOwner' || key === `prt:${SUCCESSOR}`) throw STORE_REFUSED
        return answer?.(key)
      })
      if (call === 'readSessionOwner') {
        mockRedis.smembers.mockResolvedValue([SUCCESSOR])
      }

      await expect(service.logout('access.token', RAW_REFRESH)).rejects.toBe(STORE_REFUSED)
      await flushMicrotasks()

      // Every write of the attempt, so one that removes the sign-in cannot be added unnoticed.
      const written = mockRedis.setRevocation.mock.calls.map(([key]) => key)
      expect(written).toEqual([`rv:${JTI}`, ...(ends === 1 ? [`prvs:${FAMILY}`] : [])])
      const deleted = mockRedis.del.mock.calls.map(([key]) => key)
      expect(deleted.sort()).toEqual([`prp:${HASH}`, `prt:${HASH}`, `psd:${HASH}`])
      expect(mockRedis.revokeFamily).not.toHaveBeenCalled()
      expect(mockHooks.afterPlatformLogout).not.toHaveBeenCalled()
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
      const names = call !== 'readSessionOwner' || key === `prt:${SUCCESSOR}`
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
    expect(mockHooks.afterPlatformLogout).toHaveBeenCalledTimes(1)
  })
})
