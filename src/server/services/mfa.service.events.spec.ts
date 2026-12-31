/**
 * @fileoverview The second-factor changes record one event each, on both planes: enabling, disabling
 * and an administrator's reset. The hook of each change fires as it does without the store, and a refused
 * append in required mode reaches the caller after the write it follows.
 *
 * @layer Test
 */

import { createHash } from 'node:crypto'

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_PLATFORM_USER_REPOSITORY,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { resolveEvents } from '../config/events-options'
import type { ResolvedOptions } from '../config/resolved-options'
import { encrypt } from '../crypto/aes-gcm'
import { generateHotp, generateTotpSecret } from '../crypto/totp'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { IAuthEventRepository } from '../interfaces/auth-event-repository.interface'
import { AuthRedisService } from '../redis/auth-redis.service'
import { AuthEventsRecorder, type AuthEventInput } from './auth-events.recorder'
import { BruteForceService } from './brute-force.service'
import { MFA_COLLABORATORS } from './__tests__/mfa-collaborators'
import { MfaService } from './mfa.service'
import { PasswordService } from './password.service'
import { SessionService } from './session.service'
import { TokenManagerService } from './token-manager.service'
import { settleDefaults, settleMocks } from '../__tests__/settle-mocks'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

/** TEST FIXTURE ONLY: a structurally valid 32-byte AES-256-GCM key, not a credential. */
const KEY = Buffer.from('nest-auth-test-encryption-key-32').toString('base64')
/** TEST FIXTURE ONLY: not a real JWT secret. */
const JWT_SECRET = 'nest-auth-test-jwt-secret-32chars+'
const HMAC_KEY = createHash('sha256')
  .update(`bymax-auth:hmac-key:v1:${JWT_SECRET}`, 'utf8')
  .digest('hex')

type Plane = 'dashboard' | 'platform'
const PLANES = ['dashboard', 'platform'] as const

/** What each plane's account is called by, and what its event says. */
const WHO = {
  dashboard: { id: 'user-1', email: 'user@example.com', tenantId: 'tenant-1', stored: 'tenant-1' },
  platform: { id: 'admin-1', email: 'admin@platform.com', tenantId: undefined, stored: '' }
} as const

const mockUserRepo = { findById: jest.fn(), updateMfa: jest.fn(), updateLastLogin: jest.fn() }
const mockPlatformUserRepo = {
  findById: jest.fn(),
  updateMfa: jest.fn(),
  updateLastLogin: jest.fn()
}
const mockRedis = {
  get: jest.fn(),
  set: jest.fn(),
  del: jest.fn(),
  getdel: jest.fn(),
  setnx: jest.fn(),
  sadd: jest.fn(),
  srem: jest.fn(),
  expire: jest.fn(),
  setIfAbsent: jest.fn(),
  eval: jest.fn(),
  revokeSessionsAndBumpEpoch: jest.fn(),
  bumpUserTokenEpoch: jest.fn()
}
const mockEmail = { sendMfaEnabledNotification: jest.fn(), sendMfaDisabledNotification: jest.fn() }
const mockHooks = {
  afterMfaEnabled: jest.fn(),
  afterMfaDisabled: jest.fn(),
  onSessionsRevoked: jest.fn()
}
const mockOptions = {
  jwt: { secret: JWT_SECRET },
  hmacKey: HMAC_KEY,
  previousHmacKeys: [],
  blockedStatuses: ['BANNED', 'INACTIVE', 'SUSPENDED'],
  mfa: { encryptionKey: KEY, issuer: 'TestApp', totpWindow: 1, recoveryCodeCount: 2 },
  sessions: { enabled: false, defaultMaxSessions: 5, evictionStrategy: 'fifo' },
  platform: { mfa: 'optional' }
}

/** The repository of a plane. */
const repoOf = (plane: Plane): typeof mockUserRepo =>
  plane === 'dashboard' ? mockUserRepo : mockPlatformUserRepo

/** Gives the plane one account whose `updateMfa` rewrites what a later read sees. */
function storeAccount(plane: Plane, enrolled: boolean, secret: string): Record<string, unknown> {
  const who = WHO[plane]
  const record: Record<string, unknown> = {
    id: who.id,
    email: who.email,
    name: 'A',
    role: 'member',
    status: 'active',
    ...(plane === 'dashboard' ? { tenantId: 'tenant-1', emailVerified: true } : {}),
    lastLoginAt: null,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    passwordHash: 'hash',
    mfaEnabled: enrolled,
    mfaSecret: enrolled ? secret : null,
    mfaRecoveryCodes: enrolled ? ['$scrypt$hashed$code1'] : null
  }
  repoOf(plane).findById.mockImplementation(() => Promise.resolve({ ...record }))
  repoOf(plane).updateMfa.mockImplementation((first: unknown, second?: unknown) => {
    const write = plane === 'platform' ? second : (first as { data: unknown }).data
    Object.assign(record, write as Record<string, unknown>)
    return Promise.resolve()
  })
  return record
}

/** A fresh secret, its stored form and a code valid for it now. */
function totp(): { code: string; stored: string; base32: string } {
  const { base32 } = generateTotpSecret()
  return {
    base32,
    stored: encrypt(base32, KEY),
    code: generateHotp(base32, Math.floor(Date.now() / 1000 / 30))
  }
}

/** The error a call rejects with. */
async function refusalOf(call: Promise<unknown>): Promise<AuthException> {
  const error: unknown = await call.then(
    () => undefined,
    (rejected: unknown) => rejected
  )
  if (!(error instanceof AuthException)) throw new Error('expected an AuthException')
  return error
}

describe('MfaService — the factor changes record events', () => {
  let service: MfaService
  const settle = jest.fn()

  beforeEach(async () => {
    jest.resetAllMocks()
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    mockRedis.get.mockResolvedValue(null)
    mockRedis.set.mockResolvedValue(undefined)
    mockRedis.del.mockResolvedValue(true)
    mockRedis.setnx.mockResolvedValue(true)
    mockRedis.expire.mockResolvedValue(undefined)
    mockRedis.setIfAbsent.mockResolvedValue(true)
    mockRedis.eval.mockResolvedValue(1)
    mockRedis.revokeSessionsAndBumpEpoch.mockResolvedValue(1)
    mockRedis.bumpUserTokenEpoch.mockResolvedValue(1)
    mockEmail.sendMfaEnabledNotification.mockResolvedValue(undefined)
    mockEmail.sendMfaDisabledNotification.mockResolvedValue(undefined)
    mockHooks.afterMfaEnabled.mockResolvedValue(undefined)
    mockHooks.afterMfaDisabled.mockResolvedValue(undefined)
    settle.mockResolvedValue(undefined)

    const module = await Test.createTestingModule({
      providers: [
        MfaService,
        ...MFA_COLLABORATORS,
        { provide: BYMAX_AUTH_OPTIONS, useValue: mockOptions },
        { provide: GUARDED_USER_REPOSITORY, useValue: mockUserRepo },
        { provide: GUARDED_PLATFORM_USER_REPOSITORY, useValue: mockPlatformUserRepo },
        { provide: AuthRedisService, useValue: mockRedis },
        { provide: TokenManagerService, useValue: { readEpoch: jest.fn().mockResolvedValue(0) } },
        {
          provide: BruteForceService,
          useValue: { isLockedOut: jest.fn(), ...settleMocks(), resetFailures: jest.fn() }
        },
        { provide: PasswordService, useValue: { hash: jest.fn(), compare: jest.fn() } },
        { provide: SessionService, useValue: { createSession: jest.fn() } },
        { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: mockEmail },
        hooksRefProvider(mockHooks),
        { provide: AuthEventsRecorder, useValue: { settle } }
      ]
    }).compile()
    service = module.get(MfaService)
  })

  afterEach(() => jest.restoreAllMocks())

  /** Arranges a pending setup and the account, and returns the code that completes it. */
  function arrangeEnable(plane: Plane): string {
    const { code, stored } = totp()
    storeAccount(plane, false, stored)
    mockRedis.get.mockResolvedValue(
      JSON.stringify({
        encryptedSecret: stored,
        hashedCodes: [],
        encryptedPlainCodes: encrypt('[]', KEY)
      })
    )
    mockRedis.getdel.mockResolvedValue('1')
    return code
  }

  /** The events recorded, as the recorder received them. */
  const recorded = (): unknown[] => settle.mock.calls.map((call) => call[0] as unknown)
  /** The type of every event recorded, in the order the recorder received them. */
  const typesRecorded = (): string[] => recorded().map((row) => (row as { type: string }).type)
  /** The address and agent of every `sessions_revoked` row, in the order stored. */
  const sweepClients = (): unknown[][] =>
    recorded()
      .filter((row) => (row as { type: string }).type === 'sessions_revoked')
      .map((row) => [(row as { ip: string }).ip, (row as { userAgent: string }).userAgent])
  /** The recorded events that are not the row a session sweep stores. */
  const rowsOtherThanSweeps = (): unknown[] =>
    recorded().filter((row) => (row as { type: string }).type !== 'sessions_revoked')

  // Scenario: an account turns the factor on, on each plane. Expected: one mfa_enabled for that account
  // with the request's address and agent, and the hook fires with the same arguments.
  it.each(PLANES)('records mfa_enabled on the %s plane and fires the hook', async (plane) => {
    const who = WHO[plane]
    const code = arrangeEnable(plane)

    await service.verifyAndEnable(who.id, code, '1.2.3.4', 'ua', plane, who.tenantId)
    await new Promise((resolve) => setImmediate(resolve))

    const rows = recorded() as Array<{ type: string }>
    expect(rows.filter((row) => row.type !== 'sessions_revoked')).toEqual([
      {
        type: 'mfa_enabled',
        plane,
        tenantId: who.stored,
        userId: who.id,
        email: who.email,
        ip: '1.2.3.4',
        userAgent: 'ua'
      }
    ])
    expect(typesRecorded()).toEqual(['mfa_enabled', 'sessions_revoked'])
    expect(mockHooks.afterMfaEnabled).toHaveBeenCalledTimes(1)
  })

  // Scenario: the store refuses the `sessions_revoked` row of the enable sweep and nothing else. Expected: the
  // factor's own event is still stored and the hook still fires, and the caller is then refused.
  it.each(PLANES)(
    'raises the refused sweep row after the %s enable was recorded',
    async (plane) => {
      const who = WHO[plane]
      const code = arrangeEnable(plane)
      settle.mockImplementation((input: { type: string }) =>
        input.type === 'sessions_revoked'
          ? Promise.reject(new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE))
          : Promise.resolve()
      )

      const error = await refusalOf(
        service.verifyAndEnable(who.id, code, '1.2.3.4', 'ua', plane, who.tenantId)
      )

      expect(error.getStatus()).toBe(503)
      expect(recorded().map((row) => (row as { type: string }).type)).toEqual([
        'mfa_enabled',
        'sessions_revoked'
      ])
      expect(mockHooks.afterMfaEnabled).toHaveBeenCalledTimes(1)
    }
  )

  // Scenario: a wrong code on enable. Expected: nothing is recorded.
  it('records nothing when the enable code is wrong', async () => {
    arrangeEnable('dashboard')

    await refusalOf(
      service.verifyAndEnable('user-1', '000000', 'ip', 'ua', 'dashboard', 'tenant-1')
    )

    expect(settle).not.toHaveBeenCalled()
  })

  // Scenario: the store refuses the append after the factor was written, as required mode does.
  // Expected: the caller sees service_unavailable and the factor stays enabled; the hook already fired.
  it('reports a refused append after the factor is enabled', async () => {
    const code = arrangeEnable('dashboard')
    settle.mockRejectedValue(new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE))

    const error = await refusalOf(
      service.verifyAndEnable('user-1', code, 'ip', 'ua', 'dashboard', 'tenant-1')
    )

    expect(error.getResponse()).toMatchObject({
      error: expect.objectContaining({ code: AUTH_ERROR_CODES.SERVICE_UNAVAILABLE })
    })
    expect(mockUserRepo.updateMfa).toHaveBeenCalledTimes(1)
    expect(mockHooks.afterMfaEnabled).toHaveBeenCalledTimes(1)
  })

  // Scenario: the sweep that follows the enable is refused, on each plane. Expected: the event is
  // stored anyway (a repeat answers MFA_ALREADY_ENABLED and could never store it), the caller gets the
  // sweep's refusal, and the notice and the hook stay where they are, after the sweep.
  it.each(PLANES)('stores mfa_enabled on the %s plane when the sweep is refused', async (plane) => {
    const who = WHO[plane]
    const code = arrangeEnable(plane)
    mockRedis.revokeSessionsAndBumpEpoch.mockRejectedValueOnce(new Error('sweep down'))

    await expect(
      service.verifyAndEnable(who.id, code, '1.2.3.4', 'ua', plane, who.tenantId)
    ).rejects.toThrow('sweep down')

    expect(recorded()).toEqual([
      expect.objectContaining({ type: 'mfa_enabled', plane, userId: who.id, ip: '1.2.3.4' })
    ])
    expect(mockHooks.afterMfaEnabled).not.toHaveBeenCalled()
  })

  // Scenario: the sweep and the append are both refused. Expected: the caller gets the sweep's error.
  it('answers the sweep refusal when the append is refused too', async () => {
    const code = arrangeEnable('dashboard')
    mockRedis.revokeSessionsAndBumpEpoch.mockRejectedValueOnce(new Error('sweep down'))
    settle.mockRejectedValue(new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE))

    await expect(
      service.verifyAndEnable('user-1', code, 'ip', 'ua', 'dashboard', 'tenant-1')
    ).rejects.toThrow('sweep down')
    expect(settle).toHaveBeenCalledTimes(1)
  })

  // Scenario: an account turns the factor off, on each plane. Expected: one mfa_disabled, both sweep rows carry the request's address and agent, and the hook fires.
  it.each(PLANES)('records mfa_disabled on the %s plane and fires the hook', async (plane) => {
    const who = WHO[plane]
    const { code, stored } = totp()
    storeAccount(plane, true, stored)

    await service.disable(who.id, code, '1.2.3.4', 'ua', plane, who.tenantId)
    await new Promise((resolve) => setImmediate(resolve))

    expect(rowsOtherThanSweeps()).toEqual([
      {
        type: 'mfa_disabled',
        plane,
        tenantId: who.stored,
        userId: who.id,
        email: who.email,
        ip: '1.2.3.4',
        userAgent: 'ua'
      }
    ])
    expect(typesRecorded()).toEqual(['mfa_disabled', 'sessions_revoked', 'sessions_revoked'])
    expect(sweepClients()).toEqual([
      ['1.2.3.4', 'ua'],
      ['1.2.3.4', 'ua']
    ])
    expect(mockHooks.afterMfaDisabled).toHaveBeenCalledTimes(1)
  })

  // Scenario: a wrong code on disable. Expected: nothing is recorded and the factor stays.
  it('records nothing when the disable code is wrong', async () => {
    const { stored } = totp()
    const record = storeAccount('dashboard', true, stored)

    await refusalOf(service.disable('user-1', '000000', 'ip', 'ua', 'dashboard', 'tenant-1'))

    expect(settle).not.toHaveBeenCalled()
    expect(record['mfaEnabled']).toBe(true)
  })

  // Scenario: an administrator resets the factor, on each plane. Expected: one mfa_reset with empty
  // address and agent (no request), and the disabled hook fires.
  it.each(PLANES)('records mfa_reset on the %s plane and fires the hook', async (plane) => {
    const who = WHO[plane]
    storeAccount(plane, true, totp().stored)

    await service.resetMfa(who.id, plane, who.tenantId)
    await new Promise((resolve) => setImmediate(resolve))

    expect(rowsOtherThanSweeps()).toEqual([
      {
        type: 'mfa_reset',
        plane,
        tenantId: who.stored,
        userId: who.id,
        email: who.email,
        ip: '',
        userAgent: ''
      }
    ])
    expect(typesRecorded()).toEqual(['mfa_reset', 'sessions_revoked', 'sessions_revoked'])
    expect(sweepClients()).toEqual([
      ['', ''],
      ['', '']
    ])
    expect(mockHooks.afterMfaDisabled).toHaveBeenCalledTimes(1)
  })

  // Scenario: an administrator's reset, through the real recorder. Expected: the stored record keeps
  // the address as `unknown` and the agent empty, since no request carries either.
  it('stores the reset with the address unknown and an empty agent', async () => {
    const append = jest.fn().mockResolvedValue(undefined)
    const port: IAuthEventRepository = {
      append,
      list: jest.fn(),
      countByReason: jest.fn(),
      countByIp: jest.fn(),
      purge: jest.fn()
    }
    const recorder = new AuthEventsRecorder(port, {
      events: resolveEvents({ enabled: true, mode: 'required' })
    } as ResolvedOptions)
    settle.mockImplementation((input: AuthEventInput) => recorder.settle(input))
    storeAccount('dashboard', true, totp().stored)

    await service.resetMfa('user-1', 'dashboard', 'tenant-1')

    expect(append).toHaveBeenCalledTimes(3)
    expect(append.mock.calls[0]?.[0]).toMatchObject({
      type: 'mfa_reset',
      userId: 'user-1',
      ip: 'unknown',
      userAgent: ''
    })
  })

  // Scenario: a reset of an account with no factor. Expected: no factor event, and the one sweep
  // that ran stores its own row.
  it('records no mfa_reset when a reset finds no factor', async () => {
    storeAccount('dashboard', false, totp().stored)

    await service.resetMfa('user-1', 'dashboard', 'tenant-1')

    expect(typesRecorded()).toEqual(['sessions_revoked'])
  })

  // Scenario: required mode refuses the append of a disable. Expected: service_unavailable after the
  // factor was cleared, the notice and the hook sent once.
  it('reports a refused append after the factor is disabled', async () => {
    const { code, stored } = totp()
    const record = storeAccount('dashboard', true, stored)
    settle.mockRejectedValue(new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE))

    const error = await refusalOf(
      service.disable('user-1', code, 'ip', 'ua', 'dashboard', 'tenant-1')
    )
    await new Promise((resolve) => setImmediate(resolve))

    expect(error.getResponse()).toMatchObject({
      error: expect.objectContaining({ code: AUTH_ERROR_CODES.SERVICE_UNAVAILABLE })
    })
    expect(record['mfaEnabled']).toBe(false)
    expect(mockHooks.afterMfaDisabled).toHaveBeenCalledTimes(1)
  })

  type Removal = 'disable' | 'reset'
  const REMOVALS: readonly Removal[] = ['disable', 'reset']

  // Scenario: the sweep after the factor is cleared is refused. Expected: the event is stored anyway
  // (a repeat finds no factor and could never store it) and the caller gets the sweep's refusal.
  it.each(REMOVALS)(
    'stores the %s event when the closing session sweep is refused',
    async (removal) => {
      const { code, stored } = totp()
      storeAccount('dashboard', true, stored)
      mockRedis.revokeSessionsAndBumpEpoch
        .mockResolvedValueOnce(1)
        .mockRejectedValueOnce(new Error('sweep down'))

      const refused =
        removal === 'disable'
          ? service.disable('user-1', code, 'ip', 'ua', 'dashboard', 'tenant-1')
          : service.resetMfa('user-1', 'dashboard', 'tenant-1')
      await expect(refused).rejects.toThrow('sweep down')

      expect(recorded()).toEqual([
        expect.objectContaining({ type: `mfa_${removal === 'disable' ? 'disabled' : 'reset'}` }),
        expect.objectContaining({ type: 'sessions_revoked' })
      ])
      expect(mockHooks.afterMfaDisabled).toHaveBeenCalledTimes(1)
    }
  )

  // Scenario: the append is refused in required mode. Expected: both session sweeps have run, so no
  // session survives the removed factor, and the caller gets service_unavailable.
  it.each(REMOVALS)(
    'completes both session sweeps when the %s append is refused',
    async (removal) => {
      const { code, stored } = totp()
      storeAccount('dashboard', true, stored)
      settle.mockRejectedValue(new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE))

      const refused =
        removal === 'disable'
          ? service.disable('user-1', code, 'ip', 'ua', 'dashboard', 'tenant-1')
          : service.resetMfa('user-1', 'dashboard', 'tenant-1')
      const error = await refusalOf(refused)

      expect(error.getResponse()).toMatchObject({
        error: expect.objectContaining({ code: AUTH_ERROR_CODES.SERVICE_UNAVAILABLE })
      })
      expect(mockRedis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(2)
    }
  )

  // Scenario: required mode and an append that never settles, on each plane. Expected: the closing
  // sweep has already run while the append is pending, so ending sessions never waits for the log.
  it.each(PLANES.flatMap((plane) => REMOVALS.map((removal) => [plane, removal] as const)))(
    'ends the sessions without waiting for the %s %s append',
    async (plane, removal) => {
      const who = WHO[plane]
      const { code, stored } = totp()
      storeAccount(plane, true, stored)
      settle.mockReturnValue(new Promise<void>(() => undefined))

      // The call stays pending on the append; it is observed through its effects.
      void (removal === 'disable'
        ? service.disable(who.id, code, 'ip', 'ua', plane, who.tenantId)
        : service.resetMfa(who.id, plane, who.tenantId))
      for (let turn = 0; turn < 5; turn += 1) {
        await new Promise((resolve) => setImmediate(resolve))
      }

      expect(settle).toHaveBeenCalledTimes(1)
      expect(mockRedis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(2)
    }
  )

  // Scenario: another call clears the factor between this call's read and its transition.
  // Expected: this call records no factor event and fires no hook; its sweep row is still stored.
  it.each(REMOVALS)(
    'records no factor event when a %s loses the race to another clear',
    async (removal) => {
      const { code, stored } = totp()
      const record = storeAccount('dashboard', true, stored)
      mockRedis.revokeSessionsAndBumpEpoch.mockImplementationOnce(() => {
        Object.assign(record, { mfaEnabled: false, mfaSecret: null, mfaRecoveryCodes: null })
        return Promise.resolve(1)
      })

      if (removal === 'disable') {
        await service.disable('user-1', code, 'ip', 'ua', 'dashboard', 'tenant-1')
      } else {
        await service.resetMfa('user-1', 'dashboard', 'tenant-1')
      }

      expect(typesRecorded()).toEqual(['sessions_revoked'])
      expect(mockHooks.afterMfaDisabled).not.toHaveBeenCalled()
    }
  )

  // Scenario: the write that clears the factor is refused after the first session sweep ran.
  // Expected: the write's own error reaches the caller, the sweep's row is stored, and no
  // mfa_disabled or mfa_reset row is, because the factor was never cleared.
  it.each(REMOVALS)(
    'stores no %s event when the write that clears the factor fails',
    async (removal) => {
      const { code, stored } = totp()
      const record = storeAccount('dashboard', true, stored)
      mockUserRepo.updateMfa.mockRejectedValue(new Error('write down'))

      const refused =
        removal === 'disable'
          ? service.disable('user-1', code, 'ip', 'ua', 'dashboard', 'tenant-1')
          : service.resetMfa('user-1', 'dashboard', 'tenant-1')
      await expect(refused).rejects.toThrow('write down')

      expect(typesRecorded()).toEqual(['sessions_revoked'])
      expect(record['mfaEnabled']).toBe(true)
      expect(mockHooks.afterMfaDisabled).not.toHaveBeenCalled()
    }
  )
})
