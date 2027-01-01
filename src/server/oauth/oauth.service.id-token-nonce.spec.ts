/**
 * @fileoverview The server-issued nonce of a native sign-in: `issueIdTokenNonce` mints it bound to the provider and
 * the tenant, and `signInWithIdToken` consumes it unless the host chose `oauth.idTokenNonce: 'client'`.
 *
 * @layer Test
 */

import { createHash } from 'node:crypto'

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
const redis = { set: jest.fn(), getdel: jest.fn() }
const NONCE_KEY = `oin:${createHash('sha256').update('raw').digest('hex')}`
const google = { name: 'google', verifyIdToken: jest.fn() }

const BASE_OPTIONS = {
  tenants: { mode: 'off' },
  sessions: { enabled: false },
  blockedStatuses: ['BANNED', 'INACTIVE', 'SUSPENDED'],
  emailVerification: { required: false }
}
const req = { ip: '1.2.3.4', headers: { 'user-agent': 'App/1.0' } } as Partial<Request> as Request

/** Builds the service over the doubles with the given `oauth` options. */
async function build(oauth: object | undefined): Promise<OAuthService> {
  const options = oauth === undefined ? BASE_OPTIONS : { ...BASE_OPTIONS, oauth }
  const module = await Test.createTestingModule({
    providers: [
      OAuthService,
      { provide: OAUTH_PLUGINS, useValue: [] },
      { provide: GUARDED_USER_REPOSITORY, useValue: userRepo },
      hooksRefProvider(hooks),
      { provide: AuthRedisService, useValue: redis },
      { provide: TokenManagerService, useValue: tokenManager },
      { provide: SessionService, useValue: sessionService },
      { provide: BYMAX_AUTH_OPTIONS, useValue: options },
      { provide: OAUTH_ID_TOKEN_VERIFIERS, useValue: [google] as readonly OAuthIdTokenVerifier[] }
    ]
  }).compile()
  return module.get(OAuthService)
}

/** The code an awaited call rejected with, or `undefined` when it resolved. */
async function codeOf(run: Promise<unknown>): Promise<string | undefined> {
  try {
    await run
  } catch (error: unknown) {
    if (!(error instanceof AuthException)) throw error
    return (error.getResponse() as { error: { code: string } }).error.code
  }
  return undefined
}

describe('the server-issued nonce of a native sign-in', () => {
  let service: OAuthService

  beforeEach(async () => {
    jest.resetAllMocks()
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    userRepo.findByOAuthId.mockResolvedValue(ACCOUNT)
    userRepo.findById.mockResolvedValue(ACCOUNT)
    userRepo.updateLastLogin.mockResolvedValue(undefined)
    hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
    tokenManager.issueTokens.mockResolvedValue(ISSUED)
    google.verifyIdToken.mockResolvedValue({
      provider: 'google',
      providerId: 'google-sub',
      email: 'person@example.com',
      emailVerified: true
    })
    service = await build(undefined)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  function signIn(extra: object = {}): ReturnType<OAuthService['signInWithIdToken']> {
    return service.signInWithIdToken(
      'google',
      { idToken: 'a.b.c', tenantId: 'tenant-1', ...extra },
      req,
      '1.2.3.4',
      'App/1.0'
    )
  }

  describe('issueIdTokenNonce', () => {
    // Scenario: a mint for a configured provider. Expected: the nonce Redis minted bound to `provider:tenant`, with
    // the 10-minute lifetime reported back. Why: the binding is what stops a nonce minted for one tenant or provider
    // from signing in to another.
    it('binds the nonce to the provider and the tenant and reports its lifetime', async () => {
      redis.set.mockResolvedValue(undefined)
      const issued = await service.issueIdTokenNonce('google', 'tenant-1', req)
      expect(issued).toStrictEqual({
        nonce: expect.stringMatching(/^[0-9a-f]{64}$/),
        expiresIn: 600
      })
      const key = `oin:${createHash('sha256').update(issued.nonce).digest('hex')}`
      expect(redis.set).toHaveBeenCalledWith(key, 'google:tenant-1', 600)
    })

    // Scenario: a provider that is not configured for ID tokens, or a malformed name. Expected: the same
    // auth.oauth_failed the sign-in gives, and no key written. Why: the mint must not reveal which providers or
    // tenants exist beyond what the sign-in already does.
    it.each([['github'], ['Google'], ['../apple']])('refuses the provider %p', async (provider) => {
      await expect(codeOf(service.issueIdTokenNonce(provider, 'tenant-1', req))).resolves.toBe(
        AUTH_ERROR_CODES.OAUTH_FAILED
      )
      expect(redis.set).not.toHaveBeenCalled()
    })

    // Scenario: Redis fails while minting. Expected: the failure propagates and no nonce is returned.
    it('never answers with a nonce it could not store', async () => {
      redis.set.mockRejectedValue(new Error('ECONNRESET'))
      await expect(service.issueIdTokenNonce('google', 'tenant-1', req)).rejects.toBeDefined()
    })
  })

  describe('signing in in server mode, the default', () => {
    // Scenario: a token and a nonce Redis issued for this provider and tenant. Expected: the session, and the nonce
    // consumed with the binding `provider:tenant`.
    it('signs in with a nonce issued for the provider and the tenant', async () => {
      redis.getdel.mockResolvedValue('google:tenant-1')
      await expect(signIn({ nonce: 'raw' })).resolves.toBe(ISSUED)
      expect(redis.getdel).toHaveBeenCalledWith(NONCE_KEY)
    })

    // Scenario: no nonce in the body. Expected: auth.oauth_failed before the provider's keys are fetched. Why: a
    // request with nothing to check must cost no outbound call.
    it.each([[undefined], [null]])(
      'refuses a sign-in whose nonce is %p before the token is verified',
      async (nonce) => {
        await expect(codeOf(signIn({ nonce }))).resolves.toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
        expect(google.verifyIdToken).not.toHaveBeenCalled()
        expect(redis.getdel).not.toHaveBeenCalled()
        expect(tokenManager.issueTokens).not.toHaveBeenCalled()
      }
    )

    // Scenario: a nonce the server never issued, expired, already used, or issued for another binding. Expected:
    // auth.oauth_failed, no account looked up, no session.
    it('refuses a nonce Redis does not accept for this binding', async () => {
      redis.getdel.mockResolvedValue('apple:tenant-1')
      await expect(codeOf(signIn({ nonce: 'raw' }))).resolves.toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
      expect(userRepo.findByOAuthId).not.toHaveBeenCalled()
      expect(tokenManager.issueTokens).not.toHaveBeenCalled()
    })

    // Scenario: a token that fails verification. Expected: the nonce is left in Redis. Why: a forged token must not
    // burn the nonce the app still holds for its real sign-in.
    it('spends the nonce only after the token verified', async () => {
      google.verifyIdToken.mockRejectedValue(new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED))
      await expect(codeOf(signIn({ nonce: 'raw' }))).resolves.toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
      expect(redis.getdel).not.toHaveBeenCalled()
    })

    // Scenario: a server-mode sign-in. Expected: the verifier receives the raw nonce to compare with the token's
    // claim, and the nonce is spent only once that comparison has passed. Why: the claim is the only link between
    // the minted nonce and the provider-signed token.
    it('hands the raw nonce to the verifier and spends it after the comparison', async () => {
      redis.getdel.mockResolvedValue('google:tenant-1')
      await signIn({ nonce: 'raw' })
      expect(google.verifyIdToken).toHaveBeenCalledWith(expect.objectContaining({ nonce: 'raw' }))
      const verified = google.verifyIdToken.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY
      const spent = redis.getdel.mock.invocationCallOrder[0] ?? Number.NEGATIVE_INFINITY
      expect(verified).toBeLessThan(spent)
    })

    // Scenario: Redis fails while consuming. Expected: the sign-in fails closed, and no client-chosen nonce is
    // accepted in its place.
    it('fails closed when Redis cannot be reached', async () => {
      redis.getdel.mockRejectedValue(new Error('ECONNRESET'))
      await expect(signIn({ nonce: 'raw' })).rejects.toBeDefined()
      expect(tokenManager.issueTokens).not.toHaveBeenCalled()
    })

    // Scenario: the option is `'server'` spelled out. Expected: the same as the default.
    it('treats an explicit server mode as the default', async () => {
      service = await build({ idTokenNonce: 'server' })
      await expect(codeOf(signIn({ nonce: undefined }))).resolves.toBe(
        AUTH_ERROR_CODES.OAUTH_FAILED
      )
    })
  })

  describe('signing in in client mode', () => {
    // Scenario: `oauth.idTokenNonce: 'client'`. Expected: Redis is never asked, the nonce is the app's own and the
    // verifier checks it as before. Why: the opt-out keeps the behavior of an app that already carries its own.
    it('leaves the nonce to the verifier and never touches Redis', async () => {
      service = await build({ idTokenNonce: 'client' })
      await expect(signIn({ nonce: 'raw' })).resolves.toBe(ISSUED)
      expect(redis.getdel).not.toHaveBeenCalled()
      expect(google.verifyIdToken).toHaveBeenCalledWith(expect.objectContaining({ nonce: 'raw' }))
    })
  })
})
