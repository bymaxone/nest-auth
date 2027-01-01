/**
 * @fileoverview A refresh asks the tenant gate about the tenant of the session it is about to
 * rotate, before the rotation script runs, and asks nothing for a record that names no user.
 *
 * @layer Test
 */

import { createHash } from 'node:crypto'

import { JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'

import { TenantGateService } from './tenant-gate.service'
import { TokenManagerService } from './token-manager.service'
import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const redis = {
  get: jest.fn(),
  set: jest.fn(),
  eval: jest.fn(),
  sadd: jest.fn(),
  srem: jest.fn(),
  expire: jest.fn(),
  getUserTokenEpoch: jest.fn(),
  rotateRefreshSession: jest.fn(),
  writeRecoveredSession: jest.fn()
}
const gate = { assertUsable: jest.fn() }
const jwt = { sign: jest.fn() }
const options = {
  jwt: {
    accessExpiresIn: '15m',
    accessCookieMaxAgeMs: 900_000,
    refreshExpiresInDays: 7,
    refreshGraceWindowSeconds: 30,
    algorithm: 'HS256',
    secret: 'test-jwt-secret-for-hmac-that-is-at-least-32-chars-long'
  },
  hmacKey: 'h'.repeat(48),
  previousHmacKeys: [],
  sessions: { enabled: false }
}
const HELD_HASH = createHash('sha256').update('old-refresh', 'utf8').digest('hex')
const SUCCESSOR = 'a'.repeat(64)

/** A session record of the given owner. */
function sessionOf(userId: string, tenantId: string): string {
  return JSON.stringify({
    userId,
    tenantId,
    role: 'member',
    device: 'Browser',
    ip: '1.2.3.4',
    createdAt: new Date().toISOString(),
    mfaEnabled: false,
    familyId: '4d6e1c2a-8b3f-4a5e-9c7d-0e1f2a3b4c5d'
  })
}

/** The code a refused refresh answered with. */
async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise
  } catch (error) {
    return ((error as AuthException).getResponse() as { error: { code: string } }).error.code
  }
  return undefined
}

/** A token manager built with no tenant gate, over the given tenants mode. */
async function buildWithoutGate(mode: 'off' | 'observe' | 'enforce'): Promise<TokenManagerService> {
  const module = await Test.createTestingModule({
    providers: [
      TokenManagerService,
      { provide: JwtService, useValue: jwt },
      {
        provide: BYMAX_AUTH_OPTIONS,
        useValue: {
          ...options,
          tenants: { mode, reservedLabels: [], cacheTtlSeconds: 30, minDeletionDelayDays: 1 }
        }
      },
      { provide: AuthRedisService, useValue: redis },
      hooksRefProvider({})
    ]
  }).compile()
  return module.get(TokenManagerService)
}

describe('TokenManagerService refresh and the tenant gate', () => {
  let service: TokenManagerService

  beforeEach(async () => {
    jest.resetAllMocks()
    jwt.sign.mockReturnValue('jwt')
    redis.get.mockResolvedValue(null)
    redis.getUserTokenEpoch.mockResolvedValue(0)
    redis.writeRecoveredSession.mockResolvedValue(true)
    gate.assertUsable.mockResolvedValue(undefined)
    const module = await Test.createTestingModule({
      providers: [
        TokenManagerService,
        { provide: JwtService, useValue: jwt },
        { provide: BYMAX_AUTH_OPTIONS, useValue: options },
        { provide: AuthRedisService, useValue: redis },
        { provide: TenantGateService, useValue: gate },
        hooksRefProvider({})
      ]
    }).compile()
    service = module.get(TokenManagerService)
  })

  it('asks the gate about the live session tenant before the rotation script', async () => {
    const order: string[] = []
    redis.get.mockImplementation(async (key: string) =>
      key === `rt:${HELD_HASH}` ? sessionOf('user-1', 'tenant-live') : null
    )
    gate.assertUsable.mockImplementation(async () => {
      order.push('gate')
    })
    redis.rotateRefreshSession.mockImplementation(async () => {
      order.push('rotate')
      return { kind: 'rotated' }
    })

    await service.reissueTokens('old-refresh', '1.2.3.4', 'Browser')

    expect(order).toEqual(['gate', 'rotate'])
    expect(gate.assertUsable).toHaveBeenCalledTimes(1)
    expect(gate.assertUsable).toHaveBeenCalledWith('tenant-live')
  })

  it('answers the gate refusal and never runs the rotation script', async () => {
    redis.get.mockImplementation(async (key: string) =>
      key === `rt:${HELD_HASH}` ? sessionOf('user-1', 'tenant-live') : null
    )
    gate.assertUsable.mockRejectedValue(new AuthException(AUTH_ERROR_CODES.TENANT_SUSPENDED))

    expect(await codeOf(service.reissueTokens('old-refresh', '1.2.3.4', 'Browser'))).toBe(
      AUTH_ERROR_CODES.TENANT_SUSPENDED
    )

    expect(redis.rotateRefreshSession).not.toHaveBeenCalled()
  })

  it('does not ask the gate about a record that names no user', async () => {
    redis.rotateRefreshSession.mockResolvedValue({ kind: 'missing' })

    expect(await codeOf(service.reissueTokens('old-refresh', '1.2.3.4', 'Browser'))).toBe(
      AUTH_ERROR_CODES.REFRESH_TOKEN_INVALID
    )

    expect(gate.assertUsable).not.toHaveBeenCalled()
  })

  it('asks the gate about the tenant of the grace record when no live session is left', async () => {
    redis.get.mockImplementation(async (key: string) =>
      key === `rp:${HELD_HASH}` ? `${SUCCESSOR}:${sessionOf('user-1', 'tenant-grace')}` : null
    )
    redis.rotateRefreshSession.mockResolvedValue({
      kind: 'grace',
      sessionJson: sessionOf('user-1', 'tenant-grace')
    })

    await service.reissueTokens('old-refresh', '1.2.3.4', 'Browser')

    expect(gate.assertUsable).toHaveBeenCalledTimes(1)
    expect(gate.assertUsable).toHaveBeenCalledWith('tenant-grace')
  })
})

describe('TokenManagerService refresh with no tenant gate', () => {
  beforeEach(() => {
    jest.resetAllMocks()
    jwt.sign.mockReturnValue('jwt')
    redis.get.mockResolvedValue(null)
    redis.getUserTokenEpoch.mockResolvedValue(0)
    redis.get.mockImplementation(async (key: string) =>
      key === `rt:${HELD_HASH}` ? sessionOf('user-1', 'tenant-live') : null
    )
    redis.rotateRefreshSession.mockResolvedValue({ kind: 'rotated' })
  })

  it('refuses with FEATURE_NOT_CONFIGURED and never runs the rotation script in enforce', async () => {
    // Scenario: a live session, tenants.mode 'enforce', no TenantGateService built.
    // Expected: FEATURE_NOT_CONFIGURED and the rotation script is not run.
    const service = await buildWithoutGate('enforce')

    expect(await codeOf(service.reissueTokens('old-refresh', '1.2.3.4', 'Browser'))).toBe(
      AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
    )

    expect(redis.rotateRefreshSession).not.toHaveBeenCalled()
  })

  it.each(['off', 'observe'] as const)('still rotates when the mode is %s', async (mode) => {
    // Scenario: a live session, no gate, a non-enforce mode.
    // Expected: the rotation script runs and no refusal is raised.
    const service = await buildWithoutGate(mode)

    expect(await codeOf(service.reissueTokens('old-refresh', '1.2.3.4', 'Browser'))).toBeUndefined()

    expect(redis.rotateRefreshSession).toHaveBeenCalledTimes(1)
  })
})
