/**
 * @fileoverview An OAuth sign-in that opens a session records `oauth_login`, preceded by `register` when
 * the flow created the account, and both precede the session, so a refused append in required mode
 * leaves none. A sign-in that stops at the MFA challenge records no login: the challenge records it. A created account
 * is registered once, even when a gate refuses it.
 * An ID-token sign-in records `login` through `id_token`.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { OAUTH_ID_TOKEN_VERIFIERS, OAUTH_PLUGINS } from './oauth.constants'
import { OAuthService } from './oauth.service'
import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { AuthRedisService } from '../redis/auth-redis.service'
import { AuthEventsRecorder } from '../services/auth-events.recorder'
import { SessionService } from '../services/session.service'
import { TokenManagerService } from '../services/token-manager.service'
import { recordRegistered, recordSignedIn } from '../utils/record-sign-in'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const AUTH_USER = {
  id: 'user-1',
  email: 'User@Example.com',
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

const SAFE_USER = {
  id: 'user-1',
  email: 'user@example.com',
  name: 'Test User',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  mfaEnabled: false,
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
  user: SAFE_USER,
  accessToken: 'access.jwt',
  rawRefreshToken: 'raw-refresh-uuid'
}

const STORED_STATE = JSON.stringify({
  provider: 'google',
  tenantId: 'tenant-1',
  codeVerifier: 'verifier-xyz'
})

const mockVerifier = { name: 'google', verifyIdToken: jest.fn() }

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

const mockHooks = {
  onOAuthLogin: jest.fn(),
  afterLogin: jest.fn()
}

const mockRedis = {
  set: jest.fn(),
  getdel: jest.fn()
}

const mockTokenManager = {
  readEpoch: jest.fn().mockResolvedValue(0),
  issueTokens: jest.fn(),
  issueMfaTempToken: jest.fn()
}

const mockSessionService = {
  createSession: jest.fn()
}

const MOCK_OPTIONS = {
  tenants: { mode: 'off' },
  oauth: { idTokenNonce: 'client' },
  sessions: { enabled: false },
  secureCookies: true,
  blockedStatuses: ['BANNED', 'INACTIVE', 'SUSPENDED'],
  emailVerification: { required: false }
}

describe('OAuthService — the sign-in record', () => {
  let service: OAuthService
  const settleEvent = jest.fn()

  beforeEach(async () => {
    jest.resetAllMocks()
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {})
    mockUserRepo.findByEmail.mockResolvedValue(null)
    mockUserRepo.updateLastLogin.mockResolvedValue(undefined)
    MOCK_OPTIONS.emailVerification.required = false
    settleEvent.mockResolvedValue(undefined)

    const module = await Test.createTestingModule({
      providers: [
        OAuthService,
        { provide: OAUTH_PLUGINS, useValue: [mockPlugin] },
        { provide: OAUTH_ID_TOKEN_VERIFIERS, useValue: [mockVerifier] },
        { provide: GUARDED_USER_REPOSITORY, useValue: mockUserRepo },
        hooksRefProvider(mockHooks),
        { provide: AuthRedisService, useValue: mockRedis },
        { provide: TokenManagerService, useValue: mockTokenManager },
        { provide: SessionService, useValue: mockSessionService },
        { provide: BYMAX_AUTH_OPTIONS, useValue: MOCK_OPTIONS },
        { provide: AuthEventsRecorder, useValue: { settle: settleEvent } }
      ]
    }).compile()

    service = module.get(OAuthService)
  })

  const callCallback = () =>
    service.handleCallback(
      'google',
      'auth-code-xyz',
      'csrf-state-abc',
      'csrf-state-abc',
      '1.2.3.4',
      'TestBrowser/1.0',
      { 'x-request-id': 'req-123' }
    )

  /** The ordinary arrangement: an unlinked identity that the hook creates an account for. */
  const setupHappyPathCreate = () => {
    mockRedis.getdel.mockResolvedValue(STORED_STATE)
    mockPlugin.exchangeCode.mockResolvedValue({ access_token: 'at-xyz', token_type: 'Bearer' })
    mockPlugin.fetchProfile.mockResolvedValue(OAUTH_PROFILE)
    mockUserRepo.findByOAuthId.mockResolvedValue(null)
    mockHooks.onOAuthLogin.mockResolvedValue({ action: 'create' })
    mockUserRepo.createWithOAuth.mockResolvedValue(AUTH_USER)
    mockTokenManager.issueTokens.mockResolvedValue(AUTH_RESULT)
  }

  const WHO = {
    plane: 'dashboard',
    tenantId: 'tenant-1',
    userId: 'user-1',
    email: 'User@Example.com',
    ip: '1.2.3.4',
    userAgent: 'TestBrowser/1.0'
  }

  // Scenario: the hook creates the account. Expected: register then oauth_login, both before the session.
  it('records register then oauth_login for a created account, before the session', async () => {
    setupHappyPathCreate()

    await callCallback()

    expect(settleEvent.mock.calls.map(([event]) => [event.type, event.via])).toEqual([
      ['register', 'oauth'],
      ['oauth_login', 'oauth']
    ])
    expect(settleEvent).toHaveBeenNthCalledWith(2, { ...WHO, type: 'oauth_login', via: 'oauth' })
    expect(settleEvent.mock.invocationCallOrder[1]!).toBeLessThan(
      mockTokenManager.issueTokens.mock.invocationCallOrder[0]!
    )
  })

  // Scenario: the hook links an existing account. Expected: only oauth_login, the account was not registered.
  it('records only oauth_login for a linked account', async () => {
    setupHappyPathCreate()
    mockHooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
    mockUserRepo.linkOAuth.mockResolvedValue(undefined)
    mockUserRepo.findById.mockResolvedValue(AUTH_USER)
    mockUserRepo.findByOAuthId.mockResolvedValue(AUTH_USER)

    await callCallback()

    expect(settleEvent.mock.calls.map(([event]) => event.type)).toEqual(['oauth_login'])
  })

  // Scenario: the created account has a second factor. Expected: its registration is stored and no
  // login is, because the challenge completion records the login.
  it('records only register when a created account stops at the MFA challenge', async () => {
    setupHappyPathCreate()
    mockUserRepo.createWithOAuth.mockResolvedValue({ ...AUTH_USER, mfaEnabled: true })
    mockTokenManager.issueMfaTempToken.mockResolvedValue('mfa.temp.jwt')

    await callCallback()

    expect(settleEvent.mock.calls.map(([event]) => event.type)).toEqual(['register'])
  })

  // Scenario: the created account's address is unverified and verification is required. Expected: the
  // sign-in is refused, and the account that now exists has exactly one register and no login.
  it('records register for a created account refused for its unverified address', async () => {
    setupHappyPathCreate()
    mockUserRepo.createWithOAuth.mockResolvedValue({ ...AUTH_USER, emailVerified: false })
    MOCK_OPTIONS.emailVerification.required = true

    await expect(callCallback()).rejects.toThrow()

    expect(settleEvent.mock.calls.map(([event]) => event.type)).toEqual(['register'])
    expect(mockTokenManager.issueTokens).not.toHaveBeenCalled()
  })

  // Scenario: the created account carries a blocked status. Expected: refused, one register, no login.
  it('records register for a created account refused for its status', async () => {
    setupHappyPathCreate()
    mockUserRepo.createWithOAuth.mockResolvedValue({ ...AUTH_USER, status: 'BANNED' })

    await expect(callCallback()).rejects.toThrow()

    expect(settleEvent.mock.calls.map(([event]) => event.type)).toEqual(['register'])
    expect(mockTokenManager.issueTokens).not.toHaveBeenCalled()
  })

  // Scenario: the store refuses the register append, as required mode does. Expected: the refusal
  // reaches the caller, no login is attempted and no session opens.
  it('opens no session when the register append is refused', async () => {
    setupHappyPathCreate()
    settleEvent.mockRejectedValue(new Error('refused'))

    await expect(callCallback()).rejects.toThrow('refused')

    expect(settleEvent.mock.calls.map(([event]) => event.type)).toEqual(['register'])
    expect(mockTokenManager.issueTokens).not.toHaveBeenCalled()
  })

  // Scenario: the store refuses the oauth_login append, as required mode does. Expected: the refusal
  // reaches the caller and no session was issued.
  it('opens no session when the append is refused', async () => {
    setupHappyPathCreate()
    settleEvent.mockRejectedValue(new Error('refused'))

    await expect(callCallback()).rejects.toThrow('refused')

    expect(mockTokenManager.issueTokens).not.toHaveBeenCalled()
  })

  // Scenario: an ID-token sign-in the hook creates an account for. Expected: register then login, both
  // through id_token, both before the session, by the sign-in route itself.
  it('records register then login through id_token for a created account, before the session', async () => {
    mockVerifier.verifyIdToken.mockResolvedValue({ ...OAUTH_PROFILE, providerId: 'g-sub' })
    mockUserRepo.findByOAuthId.mockResolvedValue(null)
    mockHooks.onOAuthLogin.mockResolvedValue({ action: 'create' })
    mockUserRepo.createWithOAuth.mockResolvedValue(AUTH_USER)
    mockTokenManager.issueTokens.mockResolvedValue(AUTH_RESULT)

    await service.signInWithIdToken(
      'google',
      { idToken: 'a.b.c', tenantId: 'tenant-1' },
      { ip: '1.2.3.4', headers: { 'user-agent': 'App/1.0' } } as never,
      '1.2.3.4',
      'App/1.0'
    )

    expect(settleEvent.mock.calls.map(([event]) => [event.type, event.via])).toEqual([
      ['register', 'id_token'],
      ['login', 'id_token']
    ])
    expect(settleEvent.mock.invocationCallOrder[1]!).toBeLessThan(
      mockTokenManager.issueTokens.mock.invocationCallOrder[0]!
    )
  })

  // Scenario: no recorder is registered. Expected: neither helper stores anything or throws.
  it('records nothing through either helper without a recorder', async () => {
    const client = { via: 'oauth', ip: 'i', userAgent: 'u' } as const

    await expect(recordRegistered(null, AUTH_USER as never, client)).resolves.toBeUndefined()
    await expect(recordSignedIn(null, AUTH_USER as never, client)).resolves.toBeUndefined()
    expect(settleEvent).not.toHaveBeenCalled()
  })
})
