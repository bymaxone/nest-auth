/**
 * @fileoverview The ids an MFA temp token names are held to the rule every other token's ids are.
 *
 * `verifyMfaTempToken` hands back the `sub` and the tenant that the challenge then completes a
 * session for, so a value the token guards refuse must not pass here: it answers the temp token's
 * own `MFA_TEMP_TOKEN_INVALID`, before Redis is read.
 */

import { JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'

import { BYMAX_AUTH_HOOKS, BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { MAX_IDENTIFIER_LENGTH } from '../utils/identifier-text'
import { AuthRedisService } from '../redis/auth-redis.service'
import { TokenManagerService } from './token-manager.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const mockJwtService = { sign: jest.fn(), decode: jest.fn(), verify: jest.fn() }
const mockRedis = {
  get: jest.fn(),
  getUserTokenEpoch: jest.fn().mockResolvedValue(0)
}
const mockOptions = {
  jwt: {
    accessExpiresIn: '15m',
    algorithm: 'HS256',
    secret: 'test-jwt-secret-for-hmac-that-is-at-least-32-chars-long'
  },
  previousHmacKeys: [],
  sessions: { enabled: false }
}

const JTI = '00000000-0000-0000-0000-000000000001'

/** The claims of a temp token that is valid on its plane, with any of them replaced. */
function claims(extra: Record<string, unknown>): Record<string, unknown> {
  return {
    jti: JTI,
    sub: 'user-1',
    type: 'mfa_challenge',
    context: 'dashboard',
    tenantId: 'tenant-1',
    iat: 0,
    exp: 9999999999,
    ...extra
  }
}

describe('the ids of an MFA temp token', () => {
  let service: TokenManagerService

  beforeEach(async () => {
    jest.clearAllMocks()
    mockRedis.getUserTokenEpoch.mockResolvedValue(0)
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

  const LONG = 'a'.repeat(MAX_IDENTIFIER_LENGTH + 1)

  // Scenario: a signed token whose `sub` the guards would refuse. Expected: the temp token's own
  // code, and the Redis entry is never read for it.
  it.each([
    ['one past the bound', LONG],
    ['a control character', 'user\n1'],
    ['an unpaired surrogate', 'user\ud800'],
    ['not a string', 7],
    ['blank', '']
  ])('refuses a sub that is %s', async (_why, sub) => {
    mockJwtService.verify.mockReturnValue(claims({ sub }))
    mockRedis.get.mockResolvedValue('user-1')

    await expect(service.verifyMfaTempToken('t')).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID } }
    })
    expect(mockRedis.get).not.toHaveBeenCalled()
  })

  // Scenario: the same for a dashboard tenant. The blank and missing forms are refused by the
  // binding rule; these are the forms only the guards catch.
  it.each([
    ['one past the bound', LONG],
    ['a control character', 'tenant\u0000-1'],
    ['an unpaired surrogate', 'tenant\udc00'],
    ['not a string', 7]
  ])('refuses a dashboard tenant that is %s', async (_why, tenantId) => {
    mockJwtService.verify.mockReturnValue(claims({ tenantId }))
    mockRedis.get.mockResolvedValue('user-1')

    await expect(service.verifyMfaTempToken('t')).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID } }
    })
    expect(mockRedis.get).not.toHaveBeenCalled()
  })

  // Scenario: the longest ids the guards admit. Expected: the token is accepted, because the temp
  // token admits identifiers up to the same bound as the guards.
  it('admits a sub and a tenant at exactly the bound', async () => {
    const edge = 'a'.repeat(MAX_IDENTIFIER_LENGTH)
    mockJwtService.verify.mockReturnValue(claims({ sub: edge, tenantId: edge }))
    mockRedis.get.mockResolvedValue(edge)

    await expect(service.verifyMfaTempToken('t')).resolves.toMatchObject({
      userId: edge,
      tenantId: edge
    })
  })

  // Scenario: a platform token has no tenant, and a sub the guards refuse. Expected: refused on the
  // sub alone, so the tenant check is not what carries the platform plane.
  it('refuses a platform sub the guards refuse', async () => {
    mockJwtService.verify.mockReturnValue(
      claims({ context: 'platform', tenantId: undefined, sub: LONG })
    )
    mockRedis.get.mockResolvedValue(LONG)

    await expect(service.verifyMfaTempToken('t')).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID } }
    })
  })
})
