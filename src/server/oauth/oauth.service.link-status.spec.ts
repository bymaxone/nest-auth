/**
 * @fileoverview `OAuthService`: an account whose status blocks sign-in is refused before a link is
 * written. The status gate that follows the account resolution is too late for a link, because
 * `linkOAuth` has already given the provider identity a standing hold on the account by then.
 *
 * The redirect callback and the native ID-token sign-in resolve the account in the same method, so
 * the native entry point stands for both here.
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

const ISSUED = { user: { id: 'user-1' }, accessToken: 'access.jwt', rawRefreshToken: 'refresh' }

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
  readEpoch: jest.fn().mockResolvedValue(0),
  issueTokens: jest.fn(),
  issueMfaTempToken: jest.fn()
}
const sessionService = { createSession: jest.fn() }
const OPTIONS = {
  tenants: { mode: 'off' },
  oauth: { idTokenNonce: 'client' },
  sessions: { enabled: false },
  blockedStatuses: ['BANNED', 'INACTIVE', 'SUSPENDED'],
  emailVerification: { required: false }
}

const google = { name: 'google', verifyIdToken: jest.fn() }
const req = { ip: '1.2.3.4', headers: { 'user-agent': 'App/1.0' } } as Partial<Request> as Request

/** Builds the service over the doubles. */
async function build(verifiers: readonly OAuthIdTokenVerifier[]): Promise<OAuthService> {
  const module = await Test.createTestingModule({
    providers: [
      OAuthService,
      { provide: OAUTH_PLUGINS, useValue: [] },
      { provide: GUARDED_USER_REPOSITORY, useValue: userRepo },
      hooksRefProvider(hooks),
      { provide: AuthRedisService, useValue: {} },
      { provide: TokenManagerService, useValue: tokenManager },
      { provide: SessionService, useValue: sessionService },
      { provide: BYMAX_AUTH_OPTIONS, useValue: OPTIONS },
      { provide: OAUTH_ID_TOKEN_VERIFIERS, useValue: verifiers }
    ]
  }).compile()
  return module.get(OAuthService)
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

describe('OAuthService: the status gate comes before a link', () => {
  let service: OAuthService

  beforeEach(async () => {
    jest.resetAllMocks()
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    google.verifyIdToken.mockResolvedValue({
      provider: 'google',
      providerId: 'google-sub',
      email: 'person@example.com',
      emailVerified: true
    })
    userRepo.findByOAuthId.mockResolvedValue(null)
    userRepo.updateLastLogin.mockResolvedValue(undefined)
    hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
    tokenManager.issueTokens.mockResolvedValue(ISSUED)
    service = await build([google])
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

  // Scenario: the account at the verified address is BANNED, SUSPENDED or INACTIVE, and the hook
  // answers `link`. Expected: the sign-in is refused with the code of the status, and `linkOAuth`
  // is never called. Why: a link written before the gate leaves the provider identity holding the
  // account of a user who was shut out; the refusal must not leave that behind.
  it.each([
    ['BANNED', AUTH_ERROR_CODES.ACCOUNT_BANNED],
    ['SUSPENDED', AUTH_ERROR_CODES.ACCOUNT_SUSPENDED],
    ['INACTIVE', AUTH_ERROR_CODES.ACCOUNT_INACTIVE]
  ])('refuses a %s account without writing the link', async (status, code) => {
    userRepo.findByEmail.mockResolvedValue({ ...ACCOUNT, status })
    userRepo.findById.mockResolvedValue({ ...ACCOUNT, status })
    await expect(codeOf(signIn())).resolves.toBe(code)
    expect(userRepo.linkOAuth).not.toHaveBeenCalled()
    expect(tokenManager.issueTokens).not.toHaveBeenCalled()
  })

  // Scenario: the same banned account, and the hook answers `reject`. Expected: auth.oauth_failed,
  // and no link. Why: the gate does not turn a hook's refusal into a status code.
  it('keeps the hook refusal as it is for a banned account', async () => {
    userRepo.findByEmail.mockResolvedValue({ ...ACCOUNT, status: 'BANNED' })
    hooks.onOAuthLogin.mockResolvedValue({ action: 'reject' })
    await expect(codeOf(signIn())).resolves.toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
    expect(userRepo.linkOAuth).not.toHaveBeenCalled()
  })

  // Scenario: an active account at the address, and the hook answers `link`. Expected: linked and
  // signed in. Why: the gate refuses a blocked status only.
  it('still links an active account', async () => {
    userRepo.findByEmail.mockResolvedValue(ACCOUNT)
    userRepo.findById.mockResolvedValue(ACCOUNT)
    await expect(signIn()).resolves.toBe(ISSUED)
    expect(userRepo.linkOAuth).toHaveBeenCalledTimes(1)
    expect(userRepo.linkOAuth).toHaveBeenCalledWith({
      id: 'user-1',
      tenantId: 'tenant-1',
      provider: 'google',
      providerId: 'google-sub'
    })
  })
})
