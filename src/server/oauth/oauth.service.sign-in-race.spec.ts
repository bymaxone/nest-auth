/**
 * @fileoverview `OAuthService`: a removal that lands between resolving the account and opening its session.
 *
 * The epoch is read first, the account is loaded by id second, and the status checks run on that
 * record, so a ban or a revocation that finished in between is seen. A refusal carries the code the
 * route declares, `oauth_failed`. An account the very request created is not loaded again.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { Request } from 'express'

import type { OAuthIdTokenVerifier } from './id-token/id-token-verifier'
import { OAUTH_ID_TOKEN_VERIFIERS, OAUTH_PLUGINS } from './oauth.constants'
import { OAuthService } from './oauth.service'
import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { SessionService } from '../services/session.service'
import { TokenManagerService } from '../services/token-manager.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const ACCOUNT = {
  id: 'user-1',
  email: 'person@example.com',
  name: 'Person',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  mfaEnabled: false,
  passwordHash: 'scrypt:salt:hash',
  mfaSecret: null,
  mfaRecoveryCodes: null,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}

const order: string[] = []
const userRepo = {
  updateLastLogin: jest.fn(),
  findByOAuthId: jest.fn(),
  findByEmail: jest.fn(),
  createWithOAuth: jest.fn(),
  linkOAuth: jest.fn(),
  findById: jest.fn()
}
const hooks = { onOAuthLogin: jest.fn() }
const tokenManager = {
  readEpoch: jest.fn(),
  issueTokens: jest.fn(),
  issueMfaTempToken: jest.fn()
}
const OPTIONS = {
  tenants: { mode: 'off' },
  oauth: { idTokenNonce: 'client' },
  sessions: { enabled: false },
  blockedStatuses: ['BANNED'],
  emailVerification: { required: false }
}
const google = { name: 'google', verifyIdToken: jest.fn() }
const req = { ip: '1.2.3.4', headers: { 'user-agent': 'App/1.0' } } as Partial<Request> as Request

/** The first read of the account (the link step) sees it unchanged; every later read sees `later`. */
function laterReads(later: unknown): () => Promise<unknown> {
  let reads = 0
  return async () => (order.push('findById'), reads++ === 0 ? ACCOUNT : later)
}

/** The code an awaited call rejected with. */
async function codeOf(run: Promise<unknown>): Promise<string | undefined> {
  try {
    await run
  } catch (error: unknown) {
    if (!(error instanceof AuthException)) throw error
    return (error.getResponse() as { error: { code: string } }).error.code
  }
  return undefined
}

describe('OAuthService: the epoch comes before the account', () => {
  let service: OAuthService

  beforeEach(async () => {
    jest.resetAllMocks()
    order.length = 0
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    google.verifyIdToken.mockResolvedValue({
      provider: 'google',
      providerId: 'google-sub',
      email: ACCOUNT.email,
      emailVerified: true
    })
    userRepo.findByOAuthId.mockResolvedValue(ACCOUNT)
    userRepo.updateLastLogin.mockResolvedValue(undefined)
    userRepo.findById.mockImplementation(async () => (order.push('findById'), ACCOUNT))
    userRepo.createWithOAuth.mockResolvedValue(ACCOUNT)
    hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
    tokenManager.readEpoch.mockImplementation(async () => (order.push('readEpoch'), 5))
    tokenManager.issueTokens.mockResolvedValue({ user: { id: ACCOUNT.id }, accessToken: 'a' })
    tokenManager.issueMfaTempToken.mockResolvedValue('temp')
    const verifiers: readonly OAuthIdTokenVerifier[] = [google]
    const module = await Test.createTestingModule({
      providers: [
        OAuthService,
        { provide: OAUTH_PLUGINS, useValue: [] },
        { provide: GUARDED_USER_REPOSITORY, useValue: userRepo },
        hooksRefProvider(hooks),
        { provide: AuthRedisService, useValue: {} },
        { provide: TokenManagerService, useValue: tokenManager },
        { provide: SessionService, useValue: { createSession: jest.fn() } },
        { provide: BYMAX_AUTH_OPTIONS, useValue: OPTIONS },
        { provide: OAUTH_ID_TOKEN_VERIFIERS, useValue: verifiers }
      ]
    }).compile()
    service = module.get(OAuthService)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  /** Signs in with the Google token of the tenant. */
  function signIn(): ReturnType<OAuthService['signInWithIdToken']> {
    return service.signInWithIdToken(
      'google',
      { idToken: 'a.b.c', nonce: 'raw', tenantId: 'tenant-1' },
      req,
      '1.2.3.4',
      'App/1.0'
    )
  }

  // Scenario: an ordinary sign-in of a linked account. Expected: the epoch is read, then the
  // account is loaded by id and tenant, and the session is written under that epoch with the
  // refusal the route declares. Why: read the other way round, a revocation in between is in neither.
  it('reads the epoch, then loads the account, and signs in under that epoch', async () => {
    await signIn()

    // The link step may read the account earlier; what follows the epoch is what counts.
    expect(order.slice(order.indexOf('readEpoch'))).toStrictEqual(['readEpoch', 'findById'])
    expect(userRepo.findById).toHaveBeenLastCalledWith({ id: 'user-1', tenantId: 'tenant-1' })
    expect(tokenManager.issueTokens).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user-1' }),
      '1.2.3.4',
      'App/1.0',
      5,
      expect.objectContaining({ refusedWith: AUTH_ERROR_CODES.OAUTH_FAILED })
    )
  })

  // Scenario: the account was banned after the sign-in resolved it. Expected: judged on the
  // record that was loaded, so refused, with no session.
  it('judges the status on the reloaded account', async () => {
    userRepo.findById.mockImplementation(laterReads({ ...ACCOUNT, status: 'BANNED' }))

    await expect(codeOf(signIn())).resolves.toBe(AUTH_ERROR_CODES.ACCOUNT_BANNED)

    expect(tokenManager.issueTokens).not.toHaveBeenCalled()
  })

  // Scenario: the account was removed after the sign-in resolved it. Expected: the declared
  // `oauth_failed`, and no session.
  it('refuses with oauth_failed when the account is gone', async () => {
    userRepo.findById.mockImplementation(laterReads(null))

    await expect(codeOf(signIn())).resolves.toBe(AUTH_ERROR_CODES.OAUTH_FAILED)

    expect(tokenManager.issueTokens).not.toHaveBeenCalled()
  })

  // Scenario: an account with MFA on. Expected: the challenge token carries the epoch read first.
  it('stamps the challenge token with the epoch it read', async () => {
    userRepo.findById.mockImplementation(laterReads({ ...ACCOUNT, mfaEnabled: true }))

    await signIn()

    expect(tokenManager.issueMfaTempToken).toHaveBeenCalledWith(
      'user-1',
      'dashboard',
      5,
      'tenant-1'
    )
  })

  // Scenario: the hook creates the account in this request. Expected: the epoch is read and the
  // account is not loaded again. Why: nothing could have revoked an account that did not exist a
  // moment ago.
  it('does not load again an account this request created', async () => {
    userRepo.findByOAuthId.mockResolvedValue(null)
    hooks.onOAuthLogin.mockResolvedValue({ action: 'create' })

    await signIn()

    expect(order).toStrictEqual(['readEpoch'])
    expect(userRepo.findById).not.toHaveBeenCalled()
    expect(tokenManager.issueTokens).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'user-1' }),
      '1.2.3.4',
      'App/1.0',
      5,
      expect.anything()
    )
  })
})
