/**
 * @fileoverview The dashboard `AuthService` stores `email_verified` and `unlock`: what each event
 * carries, that an unlock is named by its address alone, that a failure of the action stores
 * nothing, and that a refused append in `events.mode: 'required'` reaches the caller after the
 * write it follows.
 *
 * Built over the real recorder, so a site that passed no recorder shows up as a missing record.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import type { Request } from 'express'

import { AuthEventsRecorder } from './auth-events.recorder'
import { AuthService } from './auth.service'
import { resolveEvents } from '../config/events-options'
import type { ResolvedOptions } from '../config/resolved-options'
import { AuthException } from '../errors/auth-exception'
import type { AuthEventRecord } from '../interfaces/auth-event-repository.interface'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const USER = {
  id: 'user-1',
  email: 'user@example.com',
  name: 'Test User',
  passwordHash: 'scrypt:salt:hash',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: false,
  mfaEnabled: false,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}
const REQUEST = { ip: '1.2.3.4', headers: { 'user-agent': 'jest' } } as Partial<Request> as Request
const RESOLVED = {
  tenants: { mode: 'off' },
  registration: 'open',
  emailVerification: { required: true, otpTtlSeconds: 600 },
  blockedStatuses: ['BANNED'],
  hmacKey: 'a'.repeat(64),
  previousHmacKeys: [],
  roles: { hierarchy: { MEMBER: [] } },
  jwt: { accessExpiresIn: '15m' },
  sessions: { enabled: true, defaultMaxSessions: 5, evictionStrategy: 'fifo' },
  bruteForce: { maxAttempts: 5, windowSeconds: 900 }
} as never

/** A recorder over `append` in the given mode. */
function recorderOver(append: jest.Mock, mode: 'required' | 'best-effort'): AuthEventsRecorder {
  const options = { events: resolveEvents({ enabled: true, mode }) } as ResolvedOptions
  const port = {
    append,
    list: jest.fn(),
    countByReason: jest.fn(),
    countByIp: jest.fn(),
    purge: jest.fn()
  }
  return new AuthEventsRecorder(port as never, options)
}

const refusing = (): jest.Mock => jest.fn().mockRejectedValue(new Error('store down'))
const accepting = (): jest.Mock => jest.fn().mockResolvedValue(undefined)
const recorded = (append: jest.Mock): AuthEventRecord[] =>
  append.mock.calls.map((call) => call[0] as AuthEventRecord)

/** The HTTP status a rejected call answers with, or 0 when it resolved. */
async function statusOf(call: Promise<unknown>): Promise<number> {
  const error: unknown = await call.then(
    () => undefined,
    (rejected: unknown) => rejected
  )
  if (error === undefined) return 0
  if (!(error instanceof AuthException)) throw error as Error
  return error.getStatus()
}

/** A service over mocks, whose recorder is the one under test. */
function build(options: {
  append: jest.Mock | null
  mode?: 'required' | 'best-effort'
  found?: Record<string, unknown> | null
  hooks?: { afterEmailVerified: jest.Mock } | null
}) {
  const userRepo = {
    findByEmail: jest.fn().mockResolvedValue(options.found === undefined ? USER : options.found),
    updateEmailVerified: jest.fn().mockResolvedValue(undefined)
  }
  const otp = { verify: jest.fn().mockResolvedValue(undefined) }
  const bruteForce = { resetFailures: jest.fn().mockResolvedValue(undefined) }
  const accountStatus = { invalidate: jest.fn().mockResolvedValue(undefined) }
  const service = new AuthService(
    RESOLVED,
    userRepo as never,
    null,
    hooksRefOf(options.hooks ?? null),
    {} as never,
    {} as never,
    bruteForce as never,
    {} as never,
    otp as never,
    {} as never,
    accountStatus as never,
    options.append === null ? null : recorderOver(options.append, options.mode ?? 'required')
  )
  return { service, userRepo, otp, bruteForce }
}

describe('AuthService account events', () => {
  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  describe('email_verified', () => {
    // Scenario: a correct code. Expected: one event for the account, with its stored address and the
    // request's address and agent, after the flag was written.
    it('stores email_verified with the account and the request', async () => {
      const append = accepting()
      const { service, userRepo } = build({ append })

      await service.verifyEmail('tenant-1', 'USER@example.com', '123456', REQUEST)

      expect(userRepo.updateEmailVerified).toHaveBeenCalledTimes(1)
      expect(recorded(append)).toEqual([
        expect.objectContaining({
          type: 'email_verified',
          plane: 'dashboard',
          tenantId: 'tenant-1',
          userId: 'user-1',
          email: 'user@example.com',
          ip: '1.2.3.4',
          userAgent: 'jest'
        })
      ])
    })

    // Scenario: a wrong code. Expected: nothing is stored.
    it('stores nothing when the code is refused', async () => {
      const append = accepting()
      const { service, otp } = build({ append })
      otp.verify.mockRejectedValue(new AuthException('auth.otp_invalid' as never))

      await expect(
        service.verifyEmail('tenant-1', USER.email, '000000', REQUEST)
      ).rejects.toBeInstanceOf(AuthException)

      expect(append).not.toHaveBeenCalled()
    })

    // Scenario: a correct code for an address no account holds. Expected: nothing is stored.
    it('stores nothing when no account holds the address', async () => {
      const append = accepting()
      const { service } = build({ append, found: null })

      await expect(
        service.verifyEmail('tenant-1', USER.email, '123456', REQUEST)
      ).rejects.toBeInstanceOf(AuthException)

      expect(append).not.toHaveBeenCalled()
    })

    // Scenario: required mode and a refused append. Expected: 503, with the flag already written and
    // the hook already fired once.
    it('answers 503 after the flag and the hook when the append is refused', async () => {
      const append = refusing()
      const hooks = { afterEmailVerified: jest.fn().mockResolvedValue(undefined) }
      const { service, userRepo } = build({ append, hooks })

      expect(await statusOf(service.verifyEmail('tenant-1', USER.email, '123456', REQUEST))).toBe(
        503
      )

      expect(userRepo.updateEmailVerified).toHaveBeenCalledTimes(1)
      expect(hooks.afterEmailVerified).toHaveBeenCalledTimes(1)
    })

    // Scenario: best-effort mode and a refused append. Expected: the verification succeeds.
    it('succeeds when a best-effort append is refused', async () => {
      const append = refusing()
      const { service } = build({ append, mode: 'best-effort' })

      await expect(
        service.verifyEmail('tenant-1', USER.email, '123456', REQUEST)
      ).resolves.toBeUndefined()
    })

    // Scenario: no recorder is provided. Expected: the verification succeeds and nothing throws.
    it('succeeds without a recorder', async () => {
      const { service } = build({ append: null })

      await expect(
        service.verifyEmail('tenant-1', USER.email, '123456', REQUEST)
      ).resolves.toBeUndefined()
    })
  })

  describe('unlock', () => {
    // Scenario: an unlock by address. Expected: one event with the normalized address, the tenant, no
    // user id and no request, after the counter was cleared.
    it('stores unlock by address, with no user id and no request', async () => {
      const append = accepting()
      const { service, bruteForce } = build({ append })

      await service.unlockAccount('  USER@Example.com ', 'tenant-1')

      expect(bruteForce.resetFailures).toHaveBeenCalledTimes(1)
      const [event] = recorded(append)
      expect(recorded(append)).toHaveLength(1)
      expect(event).toMatchObject({
        type: 'unlock',
        plane: 'dashboard',
        tenantId: 'tenant-1',
        email: 'user@example.com',
        ip: 'unknown',
        userAgent: ''
      })
      expect(event?.userId).toBeNull()
    })

    // Scenario: the counter cannot be cleared. Expected: the error reaches the caller and nothing is
    // stored, since nothing was unlocked.
    it('stores nothing when the counter cannot be cleared', async () => {
      const append = accepting()
      const { service, bruteForce } = build({ append })
      bruteForce.resetFailures.mockRejectedValue(new Error('redis down'))

      await expect(service.unlockAccount(USER.email, 'tenant-1')).rejects.toThrow('redis down')

      expect(append).not.toHaveBeenCalled()
    })

    // Scenario: required mode and a refused append. Expected: 503 with the counter already cleared.
    it('answers 503 with the counter cleared when the append is refused', async () => {
      const append = refusing()
      const { service, bruteForce } = build({ append })

      expect(await statusOf(service.unlockAccount(USER.email, 'tenant-1'))).toBe(503)

      expect(bruteForce.resetFailures).toHaveBeenCalledTimes(1)
    })

    // Scenario: no recorder is provided. Expected: the unlock succeeds.
    it('succeeds without a recorder', async () => {
      const { service } = build({ append: null })

      await expect(service.unlockAccount(USER.email, 'tenant-1')).resolves.toBeUndefined()
    })
  })
})
