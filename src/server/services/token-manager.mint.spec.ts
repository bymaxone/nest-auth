import { createHash } from 'node:crypto'

import { JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'

import { BYMAX_AUTH_HOOKS, BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { TokenManagerService } from './token-manager.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const FIXED_JWT = 'signed.jwt.token'
const JWT_SECRET = 'test-jwt-secret-for-hmac-that-is-at-least-32-chars-long'

const mockJwtService = {
  sign: jest.fn().mockReturnValue(FIXED_JWT),
  decode: jest.fn(),
  verify: jest.fn()
}
const mockRedis = {
  set: jest.fn().mockResolvedValue(undefined),
  get: jest.fn().mockResolvedValue(null),
  getUserTokenEpoch: jest.fn().mockResolvedValue(0),
  writeNewSession: jest.fn().mockResolvedValue(true),
  eval: jest.fn(),
  sadd: jest.fn().mockResolvedValue(1),
  expire: jest.fn().mockResolvedValue(undefined)
}
const mockOptions = {
  jwt: {
    accessExpiresIn: '15m',
    accessCookieMaxAgeMs: 900_000,
    refreshExpiresInDays: 7,
    refreshGraceWindowSeconds: 30,
    algorithm: 'HS256',
    secret: JWT_SECRET
  },
  hmacKey: createHash('sha256')
    .update(`bymax-auth:hmac-key:v1:${JWT_SECRET}`, 'utf8')
    .digest('hex'),
  previousHmacKeys: [],
  sessions: { enabled: false }
}
const SAFE_ADMIN = {
  id: 'admin-1',
  email: 'admin@platform.com',
  name: 'Platform Admin',
  role: 'super-admin',
  status: 'active',
  mfaEnabled: false,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01')
}

describe('TokenManagerService', () => {
  let service: TokenManagerService

  beforeEach(async () => {
    jest.clearAllMocks()
    const module = await Test.createTestingModule({
      providers: [
        TokenManagerService,
        { provide: JwtService, useValue: mockJwtService },
        { provide: BYMAX_AUTH_OPTIONS, useValue: mockOptions },
        { provide: AuthRedisService, useValue: mockRedis },
        hooksRefProvider({})
      ]
    }).compile()
    service = module.get(TokenManagerService)
  })

  // A token is verified against the identifier rules of the guards, so an id the guards would refuse
  // is refused where it is minted: otherwise a host id with a control character would yield a token
  // that every request then answers with TOKEN_INVALID, and the sign-in would look like it worked.
  describe('minting refuses an identifier the guards refuse', () => {
    const DASHBOARD = {
      sub: 'user-1',
      tenantId: 'tenant-1',
      role: 'member',
      type: 'dashboard',
      status: 'active',
      mfaEnabled: false,
      mfaVerified: false
    } as const

    const refusedWithInternal = (mint: () => unknown): void => {
      expect(mint).toThrow(AuthException)
      try {
        mint()
      } catch (error) {
        expect((error as AuthException).getResponse()).toMatchObject({
          error: { code: AUTH_ERROR_CODES.INTERNAL }
        })
      }
      expect(mockJwtService.sign).not.toHaveBeenCalled()
    }

    // Scenario: a host user id with a control character reaches the dashboard mint.
    // Expected: the mint is refused with INTERNAL and nothing is signed.
    it('refuses a dashboard user id with a control character', () => {
      refusedWithInternal(() => service.issueAccess({ ...DASHBOARD, sub: 'user\n1' }))
    })

    // Scenario: a host tenant id with a control character reaches the dashboard mint.
    it('refuses a dashboard tenant id with a control character', () => {
      refusedWithInternal(() => service.issueAccess({ ...DASHBOARD, tenantId: 'acme\u0000' }))
    })

    // Scenario: ids at exactly the guard bound, of ordinary characters, are still minted.
    it('mints a user id and a tenant id at the 256-unit bound', () => {
      expect(
        service.issueAccess({ ...DASHBOARD, sub: 'u'.repeat(256), tenantId: 't'.repeat(256) })
      ).toBe(FIXED_JWT)
    })

    // Scenario: the MFA challenge token carries the same two claims.
    it('refuses a challenge token for a user id or a tenant id with a control character', async () => {
      await expect(
        service.issueMfaTempToken('user\r1', 'dashboard', 0, 'tenant-1')
      ).rejects.toThrow(AuthException)
      await expect(service.issueMfaTempToken('user-1', 'dashboard', 0, 'a\u007fb')).rejects.toThrow(
        AuthException
      )
      expect(mockJwtService.sign).not.toHaveBeenCalled()
      expect(mockRedis.set).not.toHaveBeenCalled()
    })

    // Scenario: the platform plane has a user id and no tenant.
    it('refuses a platform user id with a control character and mints an ordinary one', async () => {
      mockRedis.set.mockResolvedValue(undefined)
      await expect(
        service.issuePlatformTokens({ ...SAFE_ADMIN, id: 'admin\n1' }, '1.2.3.4', 'Firefox', 0)
      ).rejects.toThrow(AuthException)
      expect(mockJwtService.sign).not.toHaveBeenCalled()
      await expect(
        service.issuePlatformTokens(SAFE_ADMIN, '1.2.3.4', 'Firefox', 0)
      ).resolves.toBeDefined()
    })
  })
})
