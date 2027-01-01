/**
 * OAuthService — what the redirect flow tells `onOAuthLogin` about how it found the account.
 *
 * The hook is told whether the account came from the subject link, and that a redirect profile
 * always carries an email claim; and an address never selects an account when the subject is
 * linked. Kept apart from `oauth.service.spec.ts`, which is frozen on the file-length baseline.
 */

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { OAUTH_PLUGINS } from './oauth.constants'
import { OAuthService } from './oauth.service'
import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthRedisService } from '../redis/auth-redis.service'
import { SessionService } from '../services/session.service'
import { TokenManagerService } from '../services/token-manager.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const AUTH_USER = {
  id: 'user-1',
  email: 'user@example.com',
  name: 'Test User',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  mfaEnabled: false,
  passwordHash: 'scrypt:salt:hash',
  mfaSecret: 'encrypted-secret',
  mfaRecoveryCodes: ['code1', 'code2'],
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}

const OAUTH_PROFILE = {
  provider: 'google',
  providerId: 'g-123',
  email: 'user@example.com',
  emailVerified: true,
  name: 'Test User'
}

const AUTH_RESULT = {
  user: { ...AUTH_USER, passwordHash: undefined },
  accessToken: 'access.jwt',
  rawRefreshToken: 'raw-refresh-uuid'
}

const STORED_STATE = JSON.stringify({
  provider: 'google',
  tenantId: 'tenant-1',
  codeVerifier: 'verifier-xyz'
})

const mockPlugin = {
  name: 'google',
  authorizeUrl: jest.fn(),
  exchangeCode: jest.fn(),
  fetchProfile: jest.fn()
}

const mockUserRepo = {
  updateLastLogin: jest.fn(),
  findByOAuthId: jest.fn(),
  findByEmail: jest.fn(),
  createWithOAuth: jest.fn(),
  linkOAuth: jest.fn(),
  findById: jest.fn()
}

const mockHooks = { onOAuthLogin: jest.fn(), afterLogin: jest.fn() }
const mockRedis = { set: jest.fn(), getdel: jest.fn() }
const mockTokenManager = {
  readEpoch: jest.fn().mockResolvedValue(0),
  issueTokens: jest.fn(),
  issueMfaTempToken: jest.fn()
}
const mockSessionService = { createSession: jest.fn() }

const MOCK_OPTIONS = {
  tenants: { mode: 'off' },
  sessions: { enabled: false },
  secureCookies: true,
  blockedStatuses: ['BANNED', 'INACTIVE', 'SUSPENDED'],
  emailVerification: { required: false }
}

/** The default happy-path mock state: a free address, a hook that creates, tokens that issue. */
function setupHappyPathCreate(): void {
  mockRedis.getdel.mockResolvedValue(STORED_STATE)
  mockPlugin.exchangeCode.mockResolvedValue({ access_token: 'at-xyz', token_type: 'Bearer' })
  mockPlugin.fetchProfile.mockResolvedValue(OAUTH_PROFILE)
  mockUserRepo.findByOAuthId.mockResolvedValue(null)
  mockHooks.onOAuthLogin.mockResolvedValue({ action: 'create' })
  mockUserRepo.createWithOAuth.mockResolvedValue(AUTH_USER)
  mockTokenManager.issueTokens.mockResolvedValue(AUTH_RESULT)
}

describe('OAuthService — the context the redirect flow gives onOAuthLogin', () => {
  let service: OAuthService

  beforeEach(async () => {
    jest.resetAllMocks()
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {})
    mockUserRepo.findByEmail.mockResolvedValue(null)
    mockUserRepo.updateLastLogin.mockResolvedValue(undefined)

    const module = await Test.createTestingModule({
      providers: [
        OAuthService,
        { provide: OAUTH_PLUGINS, useValue: [mockPlugin] },
        { provide: GUARDED_USER_REPOSITORY, useValue: mockUserRepo },
        hooksRefProvider(mockHooks),
        { provide: AuthRedisService, useValue: mockRedis },
        { provide: TokenManagerService, useValue: mockTokenManager },
        { provide: SessionService, useValue: mockSessionService },
        { provide: BYMAX_AUTH_OPTIONS, useValue: MOCK_OPTIONS }
      ]
    }).compile()

    service = module.get(OAuthService)
  })

  // Rows 1 and 2, redirect flow. Scenario: an unlinked identity, then a linked one. Expected: the
  // hook is told whether the account came from the subject link, and that the redirect profile
  // always carries an email claim.
  it.each([
    ['an unlinked identity', null, { linkedBySubject: false, emailClaimed: true }],
    ['a linked identity', AUTH_USER, { linkedBySubject: true, emailClaimed: true }]
  ])('tells onOAuthLogin how it found %s', async (_case, linked, oauthLogin) => {
    setupHappyPathCreate()
    mockUserRepo.findByOAuthId.mockResolvedValue(linked)

    await service.handleCallback('google', 'code', 'state', 'state', '1.2.3.4', 'UA', {})

    expect(mockHooks.onOAuthLogin.mock.calls[0]?.[2]).toEqual(
      expect.objectContaining({ oauthLogin })
    )
  })

  // Row 3, redirect flow. Scenario: the subject is linked to one account and the profile's
  // address belongs to another. Expected: the hook is offered the subject's account; the address
  // never selects an account.
  it('never selects an account by the address when the subject is linked', async () => {
    setupHappyPathCreate()
    mockPlugin.fetchProfile.mockResolvedValue({ ...OAUTH_PROFILE, email: 'other@example.com' })
    mockUserRepo.findByOAuthId.mockResolvedValue(AUTH_USER)
    mockHooks.onOAuthLogin.mockResolvedValue({ action: 'reject' })

    await expect(
      service.handleCallback('google', 'code', 'state', 'state', '1.2.3.4', 'UA', {})
    ).rejects.toMatchObject({ response: { error: { code: AUTH_ERROR_CODES.OAUTH_FAILED } } })

    expect(mockUserRepo.findByEmail).not.toHaveBeenCalled()
    expect(mockHooks.onOAuthLogin.mock.calls[0]?.[1]).toEqual(
      expect.objectContaining({ id: AUTH_USER.id })
    )
    expect(mockUserRepo.linkOAuth).not.toHaveBeenCalled()
  })
})
