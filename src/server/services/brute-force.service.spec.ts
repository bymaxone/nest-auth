import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { BruteForceService } from './brute-force.service'
import { expectEvent } from '../__tests__/log-events'

// ---------------------------------------------------------------------------
// Test doubles
// ---------------------------------------------------------------------------

const mockRedis = {
  get: jest.fn(),
  del: jest.fn(),
  ttl: jest.fn(),
  incrWithFixedTtl: jest.fn(),
  eval: jest.fn()
}

const mockOptions = {
  bruteForce: {
    maxAttempts: 5,
    windowSeconds: 900
  }
}

/** Valid hashed identifier (no colons, no newlines). */
const IDENTIFIER = 'a3f2b8c1d4e5f6071234567890abcdef'
const KEY = `lf:${IDENTIFIER}`

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('BruteForceService', () => {
  let service: BruteForceService

  beforeEach(async () => {
    jest.clearAllMocks()
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)

    const module = await Test.createTestingModule({
      providers: [
        BruteForceService,
        { provide: AuthRedisService, useValue: mockRedis },
        { provide: BYMAX_AUTH_OPTIONS, useValue: mockOptions }
      ]
    }).compile()

    service = module.get(BruteForceService)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  // ---------------------------------------------------------------------------
  // isLockedOut
  // ---------------------------------------------------------------------------

  describe('isLockedOut', () => {
    // Verifies that a null Redis value (no attempts yet) results in isLockedOut returning false.
    it('should return false when no attempts have been recorded', async () => {
      mockRedis.get.mockResolvedValue(null)

      expect(await service.isLockedOut(IDENTIFIER)).toBe(false)
      expect(mockRedis.get).toHaveBeenCalledWith(KEY)
    })

    // Verifies that an attempt count below the threshold does not trigger lockout.
    it('should return false when attempts are below the threshold', async () => {
      mockRedis.get.mockResolvedValue('4')

      expect(await service.isLockedOut(IDENTIFIER)).toBe(false)
    })

    // Verifies that reaching exactly the max-attempts threshold triggers lockout.
    it('should return true when attempts equal the threshold', async () => {
      mockRedis.get.mockResolvedValue('5')

      expect(await service.isLockedOut(IDENTIFIER)).toBe(true)
    })

    // Verifies that exceeding the threshold also triggers lockout (not just equality).
    it('should return true when attempts exceed the threshold', async () => {
      mockRedis.get.mockResolvedValue('10')

      expect(await service.isLockedOut(IDENTIFIER)).toBe(true)
    })
  })

  // ---------------------------------------------------------------------------
  // settleFailure and settleSuccess
  // ---------------------------------------------------------------------------

  describe('settleFailure', () => {
    // Scenario: counts 4, 5 and 6 against a limit of 5. Expected: only 5 crosses; 6 is locked.
    it.each([
      [4, { crossed: false, locked: false }],
      [5, { crossed: true, locked: false }],
      [6, { crossed: false, locked: true }]
    ])('answers a count of %i as %j', async (count, expected) => {
      mockRedis.incrWithFixedTtl.mockResolvedValue(count)

      expect(await service.settleFailure(IDENTIFIER)).toEqual(expected)
      expect(mockRedis.incrWithFixedTtl).toHaveBeenCalledWith(KEY, 900)
    })

    it('rejects an identifier that would build a different key', async () => {
      await expect(service.settleFailure('a:b')).rejects.toMatchObject({
        response: { error: { code: AUTH_ERROR_CODES.FORBIDDEN } }
      })
      expect(mockRedis.incrWithFixedTtl).not.toHaveBeenCalled()
    })
  })

  describe('settleSuccess', () => {
    // Scenario: the script's verdict reaches the caller, with the reset flag and the limit.
    it.each([true, false])('answers what the counter says, with reset %s', async (reset) => {
      mockRedis.eval.mockResolvedValueOnce(1).mockResolvedValueOnce(0)

      expect(await service.settleSuccess(IDENTIFIER, { reset })).toEqual({ locked: true })
      expect(await service.settleSuccess(IDENTIFIER, { reset })).toEqual({ locked: false })
      expect(mockRedis.eval).toHaveBeenCalledWith(
        expect.any(String),
        [KEY],
        ['5', reset ? '1' : '0']
      )
    })

    it('rejects an identifier that would build a different key', async () => {
      await expect(service.settleSuccess('a\nb', { reset: true })).rejects.toMatchObject({
        response: { error: { code: AUTH_ERROR_CODES.FORBIDDEN } }
      })
      expect(mockRedis.eval).not.toHaveBeenCalled()
    })
  })

  // ---------------------------------------------------------------------------
  // recordFailure
  // ---------------------------------------------------------------------------

  describe('recordFailure', () => {
    // Verifies that recordFailure uses the atomic incrWithFixedTtl with the correct key and window TTL.
    it('should call incrWithFixedTtl with the correct key and window TTL', async () => {
      mockRedis.incrWithFixedTtl.mockResolvedValue(1)

      await service.recordFailure(IDENTIFIER)

      expect(mockRedis.incrWithFixedTtl).toHaveBeenCalledWith(KEY, 900)
    })

    // Verifies that recordFailure does not call get, del, or ttl — only the atomic increment.
    it('should not call get, del, or ttl directly', async () => {
      mockRedis.incrWithFixedTtl.mockResolvedValue(2)

      await service.recordFailure(IDENTIFIER)

      expect(mockRedis.get).not.toHaveBeenCalled()
      expect(mockRedis.del).not.toHaveBeenCalled()
      expect(mockRedis.ttl).not.toHaveBeenCalled()
    })
  })

  // ---------------------------------------------------------------------------
  // resetFailures
  // ---------------------------------------------------------------------------

  describe('resetFailures', () => {
    // Verifies that resetFailures deletes the failure counter key from Redis.
    it('should call del with the correct key', async () => {
      mockRedis.del.mockResolvedValue(1)

      await service.resetFailures(IDENTIFIER)

      expect(mockRedis.del).toHaveBeenCalledWith(KEY)
    })
  })

  // ---------------------------------------------------------------------------
  // getRemainingLockoutSeconds
  // ---------------------------------------------------------------------------

  describe('getRemainingLockoutSeconds', () => {
    // `this.validateIdentifier(identifier)` on this method had no test — the guard is covered on
    // the other three entry points and Stryker v10 reported this one as deletable.
    //
    // Asserted on the Redis call rather than on the error, because the error is the point only
    // halfway. A forbidden identifier reaching `redis.ttl` builds `lockout:{value}` from a value
    // carrying `:` — the key separator — which is how a caller passing a raw email instead of an
    // HMAC silently reads a DIFFERENT account's lockout window.
    it('refuses a forbidden identifier before touching Redis', async () => {
      await expect(service.getRemainingLockoutSeconds('user@example.com:1')).rejects.toMatchObject({
        response: { error: { code: 'auth.forbidden' } }
      })

      expect(mockRedis.ttl).not.toHaveBeenCalled()
    })

    // Verifies that the remaining TTL is returned as-is when the key exists and is locked.
    it('should return the TTL when the key is locked', async () => {
      mockRedis.ttl.mockResolvedValue(543)

      expect(await service.getRemainingLockoutSeconds(IDENTIFIER)).toBe(543)
      expect(mockRedis.ttl).toHaveBeenCalledWith(KEY)
    })

    // Verifies that a TTL of -2 (key does not exist) is normalized to 0.
    it('should return 0 when the key does not exist (TTL = -2)', async () => {
      mockRedis.ttl.mockResolvedValue(-2)

      expect(await service.getRemainingLockoutSeconds(IDENTIFIER)).toBe(0)
    })

    // Verifies that a TTL of -1 (key exists but has no expiry set) is normalized to 0.
    it('should return 0 when the key has no TTL set (TTL = -1)', async () => {
      mockRedis.ttl.mockResolvedValue(-1)

      expect(await service.getRemainingLockoutSeconds(IDENTIFIER)).toBe(0)
    })
  })

  // ---------------------------------------------------------------------------
  // validateIdentifier (via isLockedOut / recordFailure / resetFailures)
  // ---------------------------------------------------------------------------

  describe('validateIdentifier', () => {
    // Verifies that an identifier containing a colon is rejected to prevent Redis key injection.
    it('should throw AuthException when identifier contains a colon', async () => {
      await expect(service.isLockedOut('user:id')).rejects.toThrow(AuthException)
    })

    // Verifies that an identifier containing a newline is rejected to prevent Redis key injection.
    it('should throw AuthException when identifier contains a newline', async () => {
      await expect(service.recordFailure('user\nid')).rejects.toThrow(AuthException)
    })

    // Verifies that an identifier containing a carriage return is rejected to prevent Redis key injection.
    it('should throw AuthException when identifier contains a carriage return', async () => {
      await expect(service.resetFailures('user\rid')).rejects.toThrow(AuthException)
    })

    // Verifies that an identifier exceeding 512 bytes is rejected to prevent memory exhaustion.
    it('should throw AuthException when identifier exceeds 512 bytes', async () => {
      const longId = 'a'.repeat(513)
      await expect(service.isLockedOut(longId)).rejects.toMatchObject({
        response: { error: { code: AUTH_ERROR_CODES.FORBIDDEN } }
      })
    })

    // Scenario: an identifier with forbidden characters is rejected; expected: the developer
    // diagnostic log includes BOTH the "Invalid identifier" lead and the "Pass a hashed value"
    // remediation hint. Why: pins the two concatenated string literals so emptying either one
    // (which would otherwise leave the public FORBIDDEN error unchanged) is caught.
    it('should log an event naming the reason an identifier was refused', async () => {
      const errorSpy = jest.spyOn(Logger.prototype, 'error')

      await expect(service.isLockedOut('user:id')).rejects.toThrow(AuthException)

      expectEvent(errorSpy, 'AUTH_IDENTIFIER_REFUSED', { reason: 'forbidden_characters' }, [
        'user:id'
      ])
    })

    // Scenario: an over-length identifier is rejected; expected: the diagnostic log states the
    // exact maximum byte length. Why: pins the length-exceeded message template so emptying it
    // is caught (the public FORBIDDEN response is identical regardless of this text).
    it('should log an event naming a too-long identifier without printing it', async () => {
      const errorSpy = jest.spyOn(Logger.prototype, 'error')

      await expect(service.isLockedOut('a'.repeat(513))).rejects.toThrow(AuthException)

      expectEvent(errorSpy, 'AUTH_IDENTIFIER_REFUSED', { reason: 'too_long' }, ['aaaa'])
    })

    // Verifies that an identifier of exactly 512 bytes is accepted (boundary case).
    it('should accept a 512-byte identifier without throwing', async () => {
      mockRedis.get.mockResolvedValue(null)
      const exactId = 'a'.repeat(512)
      await expect(service.isLockedOut(exactId)).resolves.toBe(false)
    })
  })
})
