/**
 * @fileoverview PlatformAuthService.login — a reset or a ban that lands while a sign-in is in flight.
 *
 * Same rule as the dashboard plane: the password is proved against the record first read, the epoch
 * is read once it is proved, and the record is loaded again so the checks and the session use it.
 * Kept apart from `platform-auth.service.spec.ts`, which is over the size limit.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { PlatformAuthService } from './platform-auth.service'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const OLD = 'scrypt:salt:old'
const NEW = 'scrypt:salt:new'
const ADMIN = {
  id: 'admin-1',
  email: 'admin@example.com',
  name: 'Super Admin',
  passwordHash: OLD,
  role: 'super_admin',
  status: 'active',
  mfaEnabled: false,
  mfaSecret: null,
  mfaRecoveryCodes: null,
  lastLoginAt: null,
  updatedAt: new Date('2026-01-01'),
  createdAt: new Date('2026-01-01')
}
const DTO = { email: ADMIN.email, password: 'SecureAdminPass123' }

type Stored = typeof ADMIN | null

/** A service over a store the test moves the moment the password comparison finishes. */
function build(
  during: (store: { record: Stored; epoch: number }) => void = () => undefined,
  accepted: string[] = [OLD],
  events: unknown = null
) {
  const store: { record: Stored; epoch: number } = { record: ADMIN, epoch: 0 }
  const order: string[] = []
  const repo = {
    findByEmail: jest.fn(async () => (order.push('findByEmail'), store.record)),
    findById: jest.fn(async () => (order.push('findById'), store.record)),
    updateLastLogin: jest.fn().mockResolvedValue(undefined)
  }
  const passwords = {
    compare: jest.fn(async (_password: string, hash: string) => {
      order.push('compare')
      during(store)
      return accepted.includes(hash)
    }),
    compareDummy: jest.fn().mockResolvedValue(false)
  }
  const tokens = {
    readEpoch: jest.fn(async () => (order.push('readEpoch'), store.epoch)),
    issuePlatformTokens: jest.fn().mockResolvedValue({ accessToken: 'a' }),
    issueMfaTempToken: jest.fn().mockResolvedValue('temp')
  }
  const bruteForce = {
    isLockedOut: jest.fn().mockResolvedValue(false),
    settleFailure: jest.fn().mockResolvedValue({ crossed: false, locked: false }),
    settleSuccess: jest.fn().mockResolvedValue({ locked: false }),
    resetFailures: jest.fn().mockResolvedValue(undefined),
    getRemainingLockoutSeconds: jest.fn().mockResolvedValue(600)
  }
  const service = new PlatformAuthService(
    repo as never,
    passwords as never,
    tokens as never,
    bruteForce as never,
    {} as never,
    { hmacKey: 'k'.repeat(64), previousHmacKeys: [], blockedStatuses: ['BANNED'] } as never,
    hooksRefOf(null),
    events as never
  )
  return { service, order, passwords, tokens, bruteForce }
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

/** The one record a locked answer stores: `locked_out`, naming no account. */
function expectLockedOutRecord(settle: jest.Mock): void {
  expect(settle).toHaveBeenCalledTimes(1)
  const stored = settle.mock.calls[0]?.[0] as Record<string, unknown>
  expect(stored).toMatchObject({ type: 'login_failed', reason: 'locked_out', userId: null })
}

describe('PlatformAuthService.login against a change in flight', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  /**
   * Scenario: an ordinary sign-in. Expected: password, then epoch, then record, and the session is
   * written under the epoch that was read. Why: read the other way round, a reset between the two
   * reads is in neither.
   */
  it('reads the epoch after the password is proved, then the record', async () => {
    const { service, order, tokens } = build((store) => {
      store.epoch = 5
    })

    await service.login(DTO, '1.2.3.4', 'jest')

    expect(order).toStrictEqual(['findByEmail', 'compare', 'readEpoch', 'findById'])
    expect(tokens.issuePlatformTokens).toHaveBeenCalledWith(
      expect.objectContaining({ id: ADMIN.id }),
      '1.2.3.4',
      'jest',
      5,
      expect.objectContaining({ refusedWith: AUTH_ERROR_CODES.INVALID_CREDENTIALS })
    )
  })

  /**
   * Scenario: a reset finished during the comparison, so the stored hash no longer matches.
   * Expected: 401 invalid_credentials, no session, and no failed attempt counted.
   */
  it('refuses a reset that finished during the comparison, without counting it', async () => {
    const { service, tokens, bruteForce } = build((store) => {
      store.record = { ...ADMIN, passwordHash: NEW }
      store.epoch = 1
    })

    await expect(code(service.login(DTO, '1.2.3.4', 'jest'))).resolves.toBe(
      AUTH_ERROR_CODES.INVALID_CREDENTIALS
    )

    expect(tokens.issuePlatformTokens).not.toHaveBeenCalled()
    expect(bruteForce.settleFailure).not.toHaveBeenCalled()
  })

  /**
   * Scenario: a rehash changed the hash during the comparison; the password is the same.
   * Expected: the sign-in succeeds. Why: a changed hash is not a reset.
   */
  it('signs in when the hash changed under the same password', async () => {
    const { service, tokens, passwords } = build(
      (store) => {
        store.record = { ...ADMIN, passwordHash: NEW }
      },
      [OLD, NEW]
    )

    await expect(service.login(DTO, '1.2.3.4', 'jest')).resolves.toBeDefined()

    expect(passwords.compare).toHaveBeenLastCalledWith(DTO.password, NEW)
    expect(tokens.issuePlatformTokens).toHaveBeenCalledTimes(1)
  })

  /** Scenario: the administrator was removed during the comparison. Expected: refused, not counted. */
  it('refuses an administrator that is gone by the time it is reloaded', async () => {
    const { service, tokens, bruteForce } = build((store) => {
      store.record = null
    })

    await expect(code(service.login(DTO, '1.2.3.4', 'jest'))).resolves.toBe(
      AUTH_ERROR_CODES.INVALID_CREDENTIALS
    )

    expect(tokens.issuePlatformTokens).not.toHaveBeenCalled()
    expect(bruteForce.settleFailure).not.toHaveBeenCalled()
  })

  /** Scenario: the administrator was banned during the comparison. Expected: judged on the reloaded record. */
  it('judges the status on the reloaded record', async () => {
    const { service, tokens } = build((store) => {
      store.record = { ...ADMIN, status: 'BANNED' }
    })

    await expect(code(service.login(DTO, '1.2.3.4', 'jest'))).resolves.toBe(
      AUTH_ERROR_CODES.ACCOUNT_BANNED
    )

    expect(tokens.issuePlatformTokens).not.toHaveBeenCalled()
  })

  /** Scenario: the administrator has MFA on. Expected: the challenge token carries the epoch read. */
  it('stamps the challenge token with the epoch it read', async () => {
    const { service, tokens } = build((store) => {
      store.record = { ...ADMIN, mfaEnabled: true }
      store.epoch = 2
    })

    await expect(service.login(DTO, '1.2.3.4', 'jest')).resolves.toMatchObject({
      mfaRequired: true
    })

    expect(tokens.issueMfaTempToken).toHaveBeenCalledWith(ADMIN.id, 'platform', 2)
  })

  /**
   * Scenario: the wrong password is the attempt that finds the counter already past the limit.
   * Expected: `account_locked` with no session, the same answer a right password gets at the limit.
   */
  it('answers a wrong password over the limit as locked', async () => {
    const events = { settle: jest.fn().mockResolvedValue(undefined), wants: () => true }
    const { service, tokens, bruteForce } = build(undefined, [], events)
    bruteForce.settleFailure.mockResolvedValueOnce({ crossed: false, locked: true })

    await expect(code(service.login(DTO, '1.2.3.4', 'jest'))).resolves.toBe(
      AUTH_ERROR_CODES.ACCOUNT_LOCKED
    )

    expect(tokens.issuePlatformTokens).not.toHaveBeenCalled()
    expectLockedOutRecord(events.settle)
  })

  /**
   * Scenario: the right password arrives once the counter is at the limit. Expected:
   * `account_locked`, no session, and the counter is not reset.
   */
  it('refuses a right password found at the limit as locked, leaving the counter', async () => {
    const events = { settle: jest.fn().mockResolvedValue(undefined), wants: () => true }
    const { service, tokens, bruteForce } = build(undefined, undefined, events)
    bruteForce.settleSuccess.mockResolvedValueOnce({ locked: true })

    await expect(code(service.login(DTO, '1.2.3.4', 'jest'))).resolves.toBe(
      AUTH_ERROR_CODES.ACCOUNT_LOCKED
    )

    expect(bruteForce.settleSuccess).toHaveBeenCalledWith(expect.any(String), { reset: false })
    expect(bruteForce.resetFailures).not.toHaveBeenCalled()
    expect(tokens.issuePlatformTokens).not.toHaveBeenCalled()
    expectLockedOutRecord(events.settle)
  })
})
