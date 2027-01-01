/**
 * @fileoverview What a refresh reads the epoch of, and what a refused session write answers with.
 *
 * @layer Test
 */

import { JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'

import { TokenManagerService } from './token-manager.service'
import { BYMAX_AUTH_HOOKS, BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const FAMILY = '4d6e1c2a-8b3f-4a5e-9c7d-0e1f2a3b4c5d'
const redis = {
  get: jest.fn(),
  set: jest.fn(),
  eval: jest.fn(),
  getUserTokenEpoch: jest.fn(),
  rotateRefreshSession: jest.fn(),
  writeNewSession: jest.fn()
}
const options = {
  tenants: { mode: 'off' },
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
const USER = {
  id: 'user-1',
  email: 'user@example.com',
  name: 'Test User',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  mfaEnabled: false,
  hasPassword: true,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}

/** A live session record of the given tenant. */
function sessionOf(userId: string, tenantId: string): string {
  return JSON.stringify({
    userId,
    tenantId,
    role: 'member',
    device: 'Browser',
    ip: '1.2.3.4',
    createdAt: new Date().toISOString(),
    mfaEnabled: false,
    familyId: FAMILY
  })
}

/** The code a refused call answers with. */
async function codeOf(call: Promise<unknown>): Promise<unknown> {
  const error: unknown = await call.then(
    () => undefined,
    (rejected: unknown) => rejected
  )
  if (!(error instanceof AuthException)) throw new Error('expected an AuthException')
  return (error.getResponse() as { error: { code: string } }).error.code
}

describe('TokenManagerService epoch read and refused write', () => {
  let service: TokenManagerService

  beforeEach(async () => {
    jest.resetAllMocks()
    redis.set.mockResolvedValue(undefined)
    redis.eval.mockResolvedValue(undefined)
    redis.getUserTokenEpoch.mockResolvedValue(0)
    redis.writeNewSession.mockResolvedValue(true)
    const module = await Test.createTestingModule({
      providers: [
        TokenManagerService,
        { provide: JwtService, useValue: { sign: jest.fn().mockReturnValue('jwt') } },
        { provide: BYMAX_AUTH_OPTIONS, useValue: options },
        { provide: AuthRedisService, useValue: redis },
        hooksRefProvider({})
      ]
    }).compile()
    service = module.get(TokenManagerService)
  })

  // Scenario: a dashboard refresh. Expected: the epoch read names the tenant of the stored session.
  // Why: the epoch key is per tenant; reading it without one reads another key.
  it('reads the epoch of a dashboard session under its tenant', async () => {
    const stored = sessionOf('user-1', 'tenant-1')
    redis.get.mockResolvedValue(stored)
    redis.rotateRefreshSession.mockResolvedValue({ kind: 'rotated', sessionJson: stored })

    await service.reissueTokens('old', '1.2.3.4', 'Browser')

    expect(redis.getUserTokenEpoch).toHaveBeenCalledWith('user-1', 'tenant-1', 'dashboard')
  })

  // Scenario: a platform refresh whose stored record carries a blank tenant. Expected: the epoch
  // read names no tenant at all. Why: the platform epoch key has none.
  it('reads the epoch of a platform session with no tenant', async () => {
    const stored = sessionOf('admin-1', '')
    redis.get.mockResolvedValue(stored)
    redis.rotateRefreshSession.mockResolvedValue({ kind: 'rotated', sessionJson: stored })

    await service.reissuePlatformTokens('old', '1.2.3.4', 'Browser')

    expect(redis.getUserTokenEpoch).toHaveBeenCalledWith('admin-1', undefined, 'platform')
  })

  // Scenario: the store refuses the session write, once with a code named and once with none.
  // Expected: the call is refused with that code, or with `token_invalid` when none was named.
  it('refuses a sign-in whose session write was refused, with the code it was given', async () => {
    redis.writeNewSession.mockResolvedValue(false)

    await expect(
      codeOf(
        service.issueTokens(USER, '1.2.3.4', 'Browser', 0, {
          refusedWith: AUTH_ERROR_CODES.INVALID_CREDENTIALS
        })
      )
    ).resolves.toBe(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
    await expect(codeOf(service.issueTokens(USER, '1.2.3.4', 'Browser', 0))).resolves.toBe(
      AUTH_ERROR_CODES.TOKEN_INVALID
    )
  })

  // Scenario: the store admits the write. Expected: the sign-in returns its tokens.
  it('signs in when the session write is admitted', async () => {
    await expect(service.issueTokens(USER, '1.2.3.4', 'Browser', 0)).resolves.toMatchObject({
      accessToken: 'jwt'
    })
  })
})
