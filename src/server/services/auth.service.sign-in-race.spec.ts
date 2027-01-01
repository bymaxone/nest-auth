/**
 * @fileoverview AuthService.login — a reset that lands while a sign-in is in flight.
 *
 * The sign-in proves the password against the record it first read. A reset that finishes after
 * that read changes the hash and advances the token epoch, and a session stored afterwards would
 * outlive it. So the epoch is read once the password is proved, the record is loaded again, and the
 * checks and the session use that record. Kept apart from `auth.service.spec.ts`, which is over the
 * size limit.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import type { Request } from 'express'

import { AuthService } from './auth.service'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const OLD = 'scrypt:salt:old'
const NEW = 'scrypt:salt:new'
const USER = {
  id: 'user-1',
  email: 'user@example.com',
  name: 'Test User',
  passwordHash: OLD,
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  mfaEnabled: false,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}
const DTO = { email: USER.email, password: 'correct', tenantId: USER.tenantId }
const REQUEST = { ip: '1.2.3.4', headers: { 'user-agent': 'jest' } } as Partial<Request> as Request

type Stored = typeof USER | null

/** A password service whose comparison is `compare`, which receives the stored hash. */
function passwordStub(compare: (hash: string) => Promise<boolean>) {
  return {
    compare: jest.fn((_password: string, hash: string) => compare(hash)),
    compareDummy: jest.fn().mockResolvedValue(false),
    needsRehash: jest.fn().mockReturnValue(false),
    hash: jest.fn().mockResolvedValue('rehashed')
  }
}

/** The brute-force guard of a sign-in that is not locked out. */
function bruteForceStub() {
  return {
    isLockedOut: jest.fn().mockResolvedValue(false),
    settleFailure: jest.fn().mockResolvedValue({ crossed: false, locked: false }),
    settleSuccess: jest.fn().mockResolvedValue({ locked: false }),
    resetFailures: jest.fn().mockResolvedValue(undefined),
    getRemainingLockoutSeconds: jest.fn().mockResolvedValue(0)
  }
}

/** The resolved options of a service that has open registration and no sessions. */
function serviceOptions(): ResolvedOptions {
  return Object.assign({} as ResolvedOptions, {
    tenants: { mode: 'off' },
    registration: 'open',
    emailVerification: { required: false, otpTtlSeconds: 600 },
    blockedStatuses: ['BANNED'],
    hmacKey: 'key',
    previousHmacKeys: [],
    sessions: { enabled: false },
    bruteForce: { maxAttempts: 5, windowSeconds: 900 }
  })
}

/**
 * A service whose store is a variable the test moves while the sign-in runs: `during` is called
 * the moment the password comparison finishes, which is where a reset lands in these cases.
 */
function build(
  during: (store: { record: Stored; epoch: number }) => void = () => undefined,
  accepted: string[] = [OLD]
) {
  const store: { record: Stored; epoch: number } = { record: USER, epoch: 0 }
  const order: string[] = []
  const userRepo = {
    findByEmail: jest.fn(async () => {
      order.push('findByEmail')
      return store.record
    }),
    findById: jest.fn(async () => {
      order.push('findById')
      return store.record
    }),
    updateLastLogin: jest.fn().mockResolvedValue(undefined)
  }
  const passwords = passwordStub(async (hash) => {
    order.push('compare')
    during(store)
    return accepted.includes(hash)
  })
  const tokens = {
    readEpoch: jest.fn(async () => {
      order.push('readEpoch')
      return store.epoch
    }),
    issueTokens: jest.fn().mockResolvedValue({ user: { id: USER.id }, accessToken: 'a' }),
    issueMfaTempToken: jest.fn().mockResolvedValue('temp')
  }
  const bruteForce = bruteForceStub()
  const options = serviceOptions()
  const service = new AuthService(
    options,
    userRepo as never,
    null,
    hooksRefOf(null),
    passwords as never,
    tokens as never,
    bruteForce as never,
    { get: jest.fn(), set: jest.fn(), del: jest.fn() } as never,
    { verify: jest.fn().mockResolvedValue(undefined) } as never,
    { createSession: jest.fn() } as never,
    { invalidate: jest.fn().mockResolvedValue(undefined) } as never
  )
  return { service, store, order, userRepo, passwords, tokens, bruteForce }
}

/** What a refused sign-in reaches the caller as. */
async function code(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (err: unknown) {
    return err instanceof AuthException
      ? (err.getResponse() as { error: { code: string } }).error.code
      : err
  }
  return undefined
}

describe('AuthService.login against a reset in flight', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  /**
   * Scenario: an ordinary sign-in. Expected: the password is compared, then the epoch is read, then
   * the record is loaded again, and the session is written under the epoch that was read.
   * Why: read in the other order, a reset between the two reads is in neither.
   */
  it('reads the epoch after the password is proved, then the record, and signs in under that epoch', async () => {
    const { service, order, tokens } = build((store) => {
      store.epoch = 7
    })

    await service.login(DTO, REQUEST)

    expect(order).toStrictEqual(['findByEmail', 'compare', 'readEpoch', 'findById'])
    expect(tokens.issueTokens).toHaveBeenCalledWith(
      expect.objectContaining({ id: USER.id }),
      '1.2.3.4',
      'jest',
      7,
      expect.objectContaining({ refusedWith: AUTH_ERROR_CODES.INVALID_CREDENTIALS })
    )
  })

  /**
   * Scenario: a reset finishes while the password is being compared, so the stored hash is now a
   * different one that the password does not match. Expected: 401 invalid_credentials, no session,
   * and the refusal is not counted against the account.
   * Why: the holder of the old password did not guess wrong; counting it would lock them out for a reset.
   */
  it('refuses a reset that finished during the comparison, without counting a failed attempt', async () => {
    const { service, tokens, bruteForce } = build((store) => {
      store.record = { ...USER, passwordHash: NEW }
      store.epoch = 1
    })

    await expect(code(service.login(DTO, REQUEST))).resolves.toBe(
      AUTH_ERROR_CODES.INVALID_CREDENTIALS
    )

    expect(tokens.issueTokens).not.toHaveBeenCalled()
    expect(bruteForce.settleFailure).not.toHaveBeenCalled()
  })

  /**
   * Scenario: a rehash replaced the hash while the password was being compared; the password is the
   * same one. Expected: the sign-in succeeds, on the record that holds the new hash.
   * Why: a hash that differs is not a reset; refusing it would sign out every user whose hash was upgraded.
   */
  it('signs in when the hash changed under the same password', async () => {
    const { service, tokens, passwords } = build(
      (store) => {
        store.record = { ...USER, passwordHash: NEW }
      },
      [OLD, NEW]
    )

    await expect(service.login(DTO, REQUEST)).resolves.toBeDefined()

    expect(passwords.compare).toHaveBeenLastCalledWith(DTO.password, NEW)
    expect(tokens.issueTokens).toHaveBeenCalledTimes(1)
  })

  /**
   * Scenario: the account was removed while the password was being compared. Expected: the same
   * refusal as a wrong password, with no count and no session.
   * Why: there is no record left to sign into, and saying so would tell the caller the account existed.
   */
  it('refuses an account that is gone by the time it is reloaded', async () => {
    const { service, tokens, bruteForce } = build((store) => {
      store.record = null
    })

    await expect(code(service.login(DTO, REQUEST))).resolves.toBe(
      AUTH_ERROR_CODES.INVALID_CREDENTIALS
    )

    expect(tokens.issueTokens).not.toHaveBeenCalled()
    expect(bruteForce.settleFailure).not.toHaveBeenCalled()
  })

  /**
   * Scenario: the account was banned while the password was being compared. Expected: the ban is
   * judged on the record that was reloaded, so the sign-in is refused.
   * Why: the checks that run on the record first read would let the banned account in.
   */
  it('judges the account state on the reloaded record', async () => {
    const { service, tokens } = build((store) => {
      store.record = { ...USER, status: 'BANNED' }
    })

    await expect(code(service.login(DTO, REQUEST))).resolves.toBe(AUTH_ERROR_CODES.ACCOUNT_BANNED)

    expect(tokens.issueTokens).not.toHaveBeenCalled()
  })

  /**
   * Scenario: the account has MFA on. Expected: the challenge token is issued under the epoch read
   * after the password was proved.
   * Why: the token is half a credential, and a reset has to be able to end it.
   */
  it('stamps the challenge token with the epoch it read', async () => {
    const { service, tokens } = build((store) => {
      store.record = { ...USER, mfaEnabled: true }
      store.epoch = 3
    })

    await expect(service.login(DTO, REQUEST)).resolves.toMatchObject({ mfaRequired: true })

    expect(tokens.issueMfaTempToken).toHaveBeenCalledWith(USER.id, 'dashboard', 3, USER.tenantId)
  })
})
