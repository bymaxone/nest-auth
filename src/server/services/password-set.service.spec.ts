/**
 * @fileoverview PasswordSetService.setPassword: an account with no password stores its first one
 * through an atomic compare-and-set, after the caller re-proves a recent sign-in.
 *
 * Covers the order of the steps (port method, read, already-set, re-proof, session, policy, hash,
 * write), what a lost race stores, and that the shared tail (sweep, notice, event) runs the same for
 * `setPassword` and `changePassword`, including when the sweep is refused.
 *
 * @layer Test
 */

jest.mock('../utils/sleep', () => ({ sleep: jest.fn().mockResolvedValue(undefined) }))

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { resolveEvents } from '../config/events-options'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { AuthEventRecord } from '../interfaces/auth-event-repository.interface'
import { AuthRedisService } from '../redis/auth-redis.service'
import { hooksRefOf, hooksRefProvider } from '../__tests__/hooks-ref-of'
import { AuthEventsRecorder } from './auth-events.recorder'
import { BruteForceService } from './brute-force.service'
import { OtpService } from './otp.service'
import { PasswordResetService } from './password-reset.service'
import { PasswordSetService } from './password-set.service'
import { PasswordService } from './password.service'
import { ReauthenticationService } from './reauthentication.service'
import { SessionService } from './session.service'
import { settleDefaults, settleMocks } from '../__tests__/settle-mocks'

/** A passwordless account: the shape a first OAuth sign-in leaves behind. */
const PASSWORDLESS = {
  id: 'u1',
  email: 'user@example.com',
  status: 'active',
  tenantId: 'tenant1',
  passwordHash: null
}

const DTO = { newPassword: 'a-brand-new-password' }

const mockUserRepo = {
  findById: jest.fn(),
  updatePassword: jest.fn(),
  setPasswordIfAbsent: jest.fn() as jest.Mock | undefined
}
const mockEmail = { sendPasswordChangedNotification: jest.fn() }
const mockPasswords = { hash: jest.fn(), assertAcceptable: jest.fn(), compare: jest.fn() }
const mockRedis = { revokeSessionsAndBumpEpoch: jest.fn(), bumpUserTokenEpoch: jest.fn() }
const mockSessions = { resolveLiveSession: jest.fn() }
const mockBruteForce = { isLockedOut: jest.fn(), ...settleMocks() }
const mockReauth = { assertReauthenticated: jest.fn() }

/** The order in which the steps of one call ran. */
let order: string[]

/** The code an AuthException carries, or the value itself when it is not one. */
async function codeOf(call: Promise<unknown>): Promise<unknown> {
  try {
    await call
    return undefined
  } catch (error: unknown) {
    if (error instanceof AuthException) {
      return (error.getResponse() as { error: { code: string } }).error.code
    }
    return error
  }
}

function recorderOver(append: jest.Mock): AuthEventsRecorder {
  const options = { events: resolveEvents({ enabled: true, mode: 'required' }) } as ResolvedOptions
  const port = {
    append,
    list: jest.fn(),
    countByReason: jest.fn(),
    countByIp: jest.fn(),
    purge: jest.fn()
  }
  return new AuthEventsRecorder(port as never, options)
}

const recorded = (append: jest.Mock): string[] =>
  append.mock.calls.map((call) => (call[0] as AuthEventRecord).type)

/** Both services, built over the same mocks: the first set and the change share one tail. */
interface Services {
  readonly set: PasswordSetService
  readonly change: PasswordResetService
}

async function buildService(recorder: AuthEventsRecorder | null = null): Promise<Services> {
  const module = await Test.createTestingModule({
    providers: [
      PasswordResetService,
      PasswordSetService,
      {
        provide: BYMAX_AUTH_OPTIONS,
        useValue: {
          passwordReset: {
            method: 'token',
            tokenTtlSeconds: 3600,
            otpLength: 6,
            otpTtlSeconds: 300
          },
          blockedStatuses: ['banned', 'suspended'],
          jwt: { secret: 'test-secret-32-characters-minimum', accessCookieMaxAgeMs: 900_000 },
          hmacKey: 'a'.repeat(64),
          previousHmacKeys: []
        }
      },
      { provide: GUARDED_USER_REPOSITORY, useValue: mockUserRepo },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: mockEmail },
      hooksRefProvider(null),
      { provide: OtpService, useValue: { verify: jest.fn() } },
      { provide: PasswordService, useValue: mockPasswords },
      { provide: AuthRedisService, useValue: mockRedis },
      { provide: SessionService, useValue: mockSessions },
      { provide: BruteForceService, useValue: mockBruteForce },
      { provide: ReauthenticationService, useValue: mockReauth },
      { provide: AuthEventsRecorder, useValue: recorder }
    ]
  }).compile()
  return { set: module.get(PasswordSetService), change: module.get(PasswordResetService) }
}

describe('PasswordSetService.setPassword', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    order = []
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
    mockUserRepo.setPasswordIfAbsent = jest.fn().mockImplementation(() => {
      order.push('write')
      return Promise.resolve(true)
    })
    mockUserRepo.findById.mockImplementation(() => {
      order.push('read')
      return Promise.resolve(PASSWORDLESS)
    })
    mockReauth.assertReauthenticated.mockImplementation(() => {
      order.push('reauth')
      return Promise.resolve(undefined)
    })
    mockPasswords.assertAcceptable.mockImplementation(() => {
      order.push('policy')
      return Promise.resolve(undefined)
    })
    mockPasswords.hash.mockImplementation(() => {
      order.push('hash')
      return Promise.resolve('$hashed$')
    })
    mockSessions.resolveLiveSession.mockImplementation(() => {
      order.push('session')
      return Promise.resolve('kept-hash')
    })
    mockRedis.revokeSessionsAndBumpEpoch.mockImplementation(() => {
      order.push('sweep')
      return Promise.resolve({ epoch: 1, revoked: [] })
    })
    mockEmail.sendPasswordChangedNotification.mockImplementation(() => {
      order.push('notice')
      return Promise.resolve(undefined)
    })
    mockBruteForce.isLockedOut.mockResolvedValue(false)
    settleDefaults(mockBruteForce)
  })
  afterEach(() => jest.restoreAllMocks())

  // Scenario: a passwordless account with a recent sign-in. Expected: the password is written once,
  // through the compare-and-set, with the hash; the sweep, notice and event follow it.
  it('stores the first password, sweeps, tells the owner and records the change', async () => {
    const append = jest.fn().mockResolvedValue(undefined)
    const service = await buildService(recorderOver(append))

    await service.set.setPassword('u1', 'tenant1', 'sid-1', DTO, 'raw-refresh')

    expect(mockReauth.assertReauthenticated).toHaveBeenCalledWith(
      'dashboard',
      'u1',
      null,
      undefined,
      'tenant1',
      'sid-1'
    )
    expect(mockUserRepo.setPasswordIfAbsent).toHaveBeenCalledWith({
      id: 'u1',
      tenantId: 'tenant1',
      passwordHash: '$hashed$'
    })
    expect(mockUserRepo.updatePassword).not.toHaveBeenCalled()
    expect(recorded(append)[0]).toBe('password_changed')
    // The second 'session' is the sweep resolving the kept session again, after the write.
    expect(order).toEqual([
      'read',
      'reauth',
      'session',
      'policy',
      'hash',
      'write',
      'session',
      'sweep',
      'notice'
    ])
  })

  // Scenario: the service is built without an event recorder, as a direct construction may. Expected: the
  // password is still stored and the owner still told; nothing is recorded.
  it('stores the password when it is constructed without an event recorder', async () => {
    const service = new PasswordSetService(
      mockUserRepo as never,
      mockEmail as never,
      hooksRefOf(null),
      mockPasswords as never,
      mockRedis as never,
      mockSessions as never,
      mockReauth as never
    )

    await service.setPassword('u1', 'tenant1', 'sid-1', DTO)

    expect(mockUserRepo.setPasswordIfAbsent).toHaveBeenCalledTimes(1)
    expect(mockEmail.sendPasswordChangedNotification).toHaveBeenCalledTimes(1)
  })

  // Scenario: the host does not implement the compare-and-set. Expected: 501 before anything is read,
  // so a host without it always answers the same.
  it('answers 501 before reading the account when the port has no setPasswordIfAbsent', async () => {
    mockUserRepo.setPasswordIfAbsent = undefined
    const service = await buildService()

    const code = await codeOf(service.set.setPassword('u1', 'tenant1', 'sid-1', DTO))

    expect(code).toBe(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    expect(mockUserRepo.findById).not.toHaveBeenCalled()
  })

  // Scenario: the account already has a password, with a recent sign-in mark and without one.
  // Expected: 409 either way, before the re-proof is asked for, and nothing written.
  it.each([
    ['a recent sign-in', undefined],
    ['no recent sign-in', new AuthException(AUTH_ERROR_CODES.REAUTHENTICATION_REQUIRED)]
  ])('refuses an account with a password before the re-proof, with %s', async (_label, reproof) => {
    const append = jest.fn().mockResolvedValue(undefined)
    const service = await buildService(recorderOver(append))
    mockUserRepo.findById.mockResolvedValue({ ...PASSWORDLESS, passwordHash: 'scrypt:stored' })
    if (reproof) mockReauth.assertReauthenticated.mockRejectedValue(reproof)

    const code = await codeOf(service.set.setPassword('u1', 'tenant1', 'sid-1', DTO))

    expect(code).toBe(AUTH_ERROR_CODES.PASSWORD_ALREADY_SET)
    expect(mockReauth.assertReauthenticated).not.toHaveBeenCalled()
    expect(mockUserRepo.setPasswordIfAbsent).not.toHaveBeenCalled()
    expect(append).not.toHaveBeenCalled()
  })

  // Scenario: the stored value is '' or undefined. Expected: the same as none; the set goes through.
  it.each([[''], [undefined]])('treats a stored %p as no password', async (stored) => {
    const service = await buildService()
    mockUserRepo.findById.mockResolvedValue({ ...PASSWORDLESS, passwordHash: stored })

    await service.set.setPassword('u1', 'tenant1', 'sid-1', DTO)

    expect(mockUserRepo.setPasswordIfAbsent).toHaveBeenCalledTimes(1)
  })

  // Scenario: the subject no longer exists. Expected: a token error, nothing written.
  it('refuses a subject that no longer exists', async () => {
    const service = await buildService()
    mockUserRepo.findById.mockResolvedValue(null)

    const code = await codeOf(service.set.setPassword('u1', 'tenant1', 'sid-1', DTO))

    expect(code).toBe(AUTH_ERROR_CODES.TOKEN_INVALID)
    expect(mockUserRepo.setPasswordIfAbsent).not.toHaveBeenCalled()
  })

  // Scenario: no recent real sign-in. Expected: the refusal reaches the caller; nothing is hashed or
  // written.
  it('writes nothing when the re-proof is refused', async () => {
    const service = await buildService()
    mockReauth.assertReauthenticated.mockRejectedValue(
      new AuthException(AUTH_ERROR_CODES.REAUTHENTICATION_REQUIRED)
    )

    const code = await codeOf(service.set.setPassword('u1', 'tenant1', 'sid-1', DTO))

    expect(code).toBe(AUTH_ERROR_CODES.REAUTHENTICATION_REQUIRED)
    expect(mockPasswords.hash).not.toHaveBeenCalled()
    expect(mockUserRepo.setPasswordIfAbsent).not.toHaveBeenCalled()
  })

  // Scenario: a password shorter than the policy minimum. Expected: the refusal the caller reads names
  // `newPassword`, the field the request carried, and nothing is written.
  it('names newPassword in the validation details of a password that is too short', async () => {
    const policy = new PasswordService(
      {
        password: { minLength: 15, costFactor: 2 ** 14, blockSize: 8, parallelization: 1 }
      } as never,
      { isBreached: jest.fn() }
    )
    const service = await buildService()
    mockPasswords.assertAcceptable.mockImplementation((plain: string, field: string) => {
      policy.assertLongEnough(plain, field)
      return Promise.resolve(undefined)
    })

    let refusal: unknown
    try {
      await service.set.setPassword('u1', 'tenant1', 'sid-1', { newPassword: 'short' })
    } catch (error: unknown) {
      refusal = error instanceof AuthException ? error.getResponse() : error
    }

    expect(refusal).toMatchObject({
      error: {
        details: [{ field: 'newPassword', message: 'newPassword must be at least 15 characters' }]
      }
    })
    expect(mockUserRepo.setPasswordIfAbsent).not.toHaveBeenCalled()
  })

  // Scenario: the re-proof and the session lookup would both refuse. Expected: the re-proof answers
  // first, so a caller with no recent sign-in learns nothing about the session it presented.
  it('asks for the re-proof before it looks at the presented session', async () => {
    const service = await buildService()
    mockReauth.assertReauthenticated.mockRejectedValue(
      new AuthException(AUTH_ERROR_CODES.REAUTHENTICATION_REQUIRED)
    )
    mockSessions.resolveLiveSession.mockRejectedValue(
      new AuthException(AUTH_ERROR_CODES.SESSION_NOT_FOUND)
    )

    const code = await codeOf(service.set.setPassword('u1', 'tenant1', 'sid-1', DTO, 'stale'))

    expect(code).toBe(AUTH_ERROR_CODES.REAUTHENTICATION_REQUIRED)
    expect(mockSessions.resolveLiveSession).not.toHaveBeenCalled()
    expect(mockPasswords.assertAcceptable).not.toHaveBeenCalled()
  })

  // Scenario: the policy or breach checker refuses the password. Expected: nothing is written.
  it('writes nothing when the new password is refused', async () => {
    const service = await buildService()
    mockPasswords.assertAcceptable.mockRejectedValue(
      new AuthException(AUTH_ERROR_CODES.PASSWORD_COMPROMISED)
    )

    const code = await codeOf(service.set.setPassword('u1', 'tenant1', 'sid-1', DTO))

    expect(code).toBe(AUTH_ERROR_CODES.PASSWORD_COMPROMISED)
    expect(mockUserRepo.setPasswordIfAbsent).not.toHaveBeenCalled()
  })

  // Scenario: a caller whose session cannot be identified. Expected: refused before the write.
  it('writes nothing when the presented session is not live', async () => {
    const service = await buildService()
    mockSessions.resolveLiveSession.mockRejectedValue(
      new AuthException(AUTH_ERROR_CODES.SESSION_NOT_FOUND)
    )

    const code = await codeOf(service.set.setPassword('u1', 'tenant1', 'sid-1', DTO, 'stale'))

    expect(code).toBe(AUTH_ERROR_CODES.SESSION_NOT_FOUND)
    expect(mockUserRepo.setPasswordIfAbsent).not.toHaveBeenCalled()
  })

  // Scenario: another writer stored a password between the read and the write. Expected: 409, and no
  // sweep, no notice and no event: nothing changed.
  it('answers 409 and does nothing else when the compare-and-set loses', async () => {
    const append = jest.fn().mockResolvedValue(undefined)
    const service = await buildService(recorderOver(append))
    mockUserRepo.setPasswordIfAbsent = jest.fn().mockResolvedValue(false)

    const code = await codeOf(service.set.setPassword('u1', 'tenant1', 'sid-1', DTO, 'raw-refresh'))

    expect(code).toBe(AUTH_ERROR_CODES.PASSWORD_ALREADY_SET)
    expect(mockRedis.revokeSessionsAndBumpEpoch).not.toHaveBeenCalled()
    expect(mockEmail.sendPasswordChangedNotification).not.toHaveBeenCalled()
    expect(append).not.toHaveBeenCalled()
  })

  // Scenario: two calls race over one passwordless account on an atomic store. Expected: exactly one
  // writes and the other is told the password is already set.
  it('lets exactly one of two concurrent calls write', async () => {
    const service = await buildService()
    let stored: string | null = null
    mockUserRepo.setPasswordIfAbsent = jest.fn().mockImplementation(({ passwordHash }) => {
      if (stored !== null) return Promise.resolve(false)
      stored = passwordHash as string
      return Promise.resolve(true)
    })

    const results = await Promise.all([
      codeOf(service.set.setPassword('u1', 'tenant1', 'sid-1', DTO)),
      codeOf(service.set.setPassword('u1', 'tenant1', 'sid-2', DTO))
    ])

    expect(results.filter((code) => code === undefined)).toHaveLength(1)
    expect(results.filter((code) => code === AUTH_ERROR_CODES.PASSWORD_ALREADY_SET)).toHaveLength(1)
    expect(stored).toBe('$hashed$')
  })

  // Scenario: the sweep is refused after the write. Expected: the owner is still told, the event is
  // still stored, and the caller gets the sweep's error: the password did change.
  describe.each([
    [
      'setPassword',
      (service: Services): Promise<void> =>
        service.set.setPassword('u1', 'tenant1', 'sid-1', DTO, 'raw-refresh')
    ],
    [
      'changePassword',
      (service: Services): Promise<void> => {
        mockUserRepo.findById.mockResolvedValue({ ...PASSWORDLESS, passwordHash: 'scrypt:stored' })
        mockPasswords.compare.mockResolvedValue(true)
        return service.change.changePassword(
          'u1',
          'tenant1',
          { currentPassword: 'old', ...DTO },
          'raw-refresh'
        )
      }
    ]
  ] as const)('%s with a refused sweep', (_name, run) => {
    it('sends the notice and stores the event, then raises the sweep error', async () => {
      const append = jest.fn().mockResolvedValue(undefined)
      const service = await buildService(recorderOver(append))
      mockRedis.revokeSessionsAndBumpEpoch.mockRejectedValue(new Error('sweep down'))

      const caught = await run(service).then(
        () => undefined,
        (error: unknown) => error
      )

      expect((caught as Error).message).toContain('sweep down')
      expect(mockEmail.sendPasswordChangedNotification).toHaveBeenCalledTimes(1)
      expect(recorded(append)).toEqual(['password_changed'])
    })
  })
})
