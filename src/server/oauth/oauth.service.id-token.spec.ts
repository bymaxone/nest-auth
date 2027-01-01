/**
 * @fileoverview `OAuthService.signInWithIdToken`: the verifier is chosen by provider, the tenant resolved as password
 * login resolves it, the subject link looked up first, an address offered to `onOAuthLogin` for linking only when
 * the provider verified it, and the same gates and issuance as the redirect callback.
 *
 * The verifiers are doubles here; the token checks themselves are specified in `id-token/`.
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
import { expectEvent } from '../__tests__/log-events'
import type { OAuthProfile } from '../interfaces/oauth-provider.interface'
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
// The nonce is the app's own here: the server-issued nonce has its own spec.
const OPTIONS = {
  tenants: { mode: 'off' },
  oauth: { idTokenNonce: 'client' },
  sessions: { enabled: false },
  blockedStatuses: ['BANNED', 'INACTIVE', 'SUSPENDED'],
  emailVerification: { required: false }
}

const google = { name: 'google', verifyIdToken: jest.fn() }
const apple = { name: 'apple', verifyIdToken: jest.fn() }

const req = { ip: '1.2.3.4', headers: { 'user-agent': 'App/1.0' } } as Partial<Request> as Request

/** A verified profile of the provider. */
function profile(provider: string, extra: Partial<OAuthProfile> = {}): OAuthProfile {
  return {
    provider,
    providerId: `${provider}-sub`,
    email: 'person@example.com',
    emailVerified: true,
    ...extra
  }
}

/** Builds the service over the doubles, with the given verifiers, hooks and options. */
async function build(
  verifiers: readonly OAuthIdTokenVerifier[] | null,
  options: object = OPTIONS,
  hookValue: object | null = hooks
): Promise<OAuthService> {
  const providers = [
    OAuthService,
    { provide: OAUTH_PLUGINS, useValue: [] },
    { provide: GUARDED_USER_REPOSITORY, useValue: userRepo },
    hooksRefProvider(hookValue),
    { provide: AuthRedisService, useValue: {} },
    { provide: TokenManagerService, useValue: tokenManager },
    { provide: SessionService, useValue: sessionService },
    { provide: BYMAX_AUTH_OPTIONS, useValue: options }
  ]
  if (verifiers !== null) providers.push({ provide: OAUTH_ID_TOKEN_VERIFIERS, useValue: verifiers })
  const module = await Test.createTestingModule({ providers }).compile()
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

describe('OAuthService.signInWithIdToken', () => {
  let service: OAuthService

  beforeEach(async () => {
    jest.resetAllMocks()
    tokenManager.readEpoch.mockResolvedValue(0)
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    userRepo.findByOAuthId.mockResolvedValue(null)
    userRepo.findByEmail.mockResolvedValue(null)
    userRepo.updateLastLogin.mockResolvedValue(undefined)
    tokenManager.issueTokens.mockResolvedValue(ISSUED)
    service = await build([google, apple])
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  /** Signs in with the provider, the tenant sent in the body. */
  function signIn(
    provider: string,
    extra: object = {}
  ): ReturnType<OAuthService['signInWithIdToken']> {
    const input = { idToken: 'a.b.c', tenantId: 'tenant-1', ...extra }
    return service.signInWithIdToken(provider, input, req, '1.2.3.4', 'App/1.0')
  }

  describe('the verifier', () => {
    // Scenario: a provider with no verifier, a malformed provider, and no verifiers registered at all. Expected:
    // auth.oauth_failed before any token is read.
    it.each([['github'], ['Google'], ['../apple'], ['x'.repeat(65)]])(
      'refuses the provider %p',
      async (provider) => {
        await expect(codeOf(signIn(provider))).resolves.toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
        expect(google.verifyIdToken).not.toHaveBeenCalled()
      }
    )

    // Scenario: a verifier registered under a name the route segment may not take: uppercase, a stray lowercase end or
    // start, a punctuation mark, 65 characters, or nothing. Expected: auth.oauth_failed and the verifier never
    // called. Why: the name is checked on its own, so the answer does not hang on the verifier lookup.
    it.each([
      ['GOOGLE'],
      ['Xgoogle'],
      ['googleX'],
      ['google!'],
      ['!google'],
      ['a'.repeat(65)],
      ['']
    ])('refuses the name %p even when a verifier carries it', async (name) => {
      const odd = { name, verifyIdToken: jest.fn() }
      service = await build([odd])
      await expect(codeOf(signIn(name))).resolves.toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
      expect(odd.verifyIdToken).not.toHaveBeenCalled()
    })

    // Scenario: a name of 64 lowercase letters, digits and hyphens. Expected: the verifier is reached, so the bound
    // is inclusive.
    it('reaches the verifier of a name of 64 characters', async () => {
      const name = 'a-1'.repeat(21) + 'b'
      const edge = {
        name,
        verifyIdToken: jest
          .fn()
          .mockRejectedValue(new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE))
      }
      service = await build([edge])
      await expect(codeOf(signIn(name))).resolves.toBe(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
      expect(edge.verifyIdToken).toHaveBeenCalledTimes(1)
    })

    // Scenario: the module registered no ID-token verifier. Expected: auth.oauth_failed for every provider.
    it('refuses every provider when none is configured', async () => {
      service = await build(null)
      await expect(codeOf(signIn('google'))).resolves.toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
    })

    // Scenario: the verifier refuses the token, or cannot fetch its keys. Expected: its exception, untouched, and no
    // account looked up.
    it.each([[AUTH_ERROR_CODES.OAUTH_FAILED], [AUTH_ERROR_CODES.SERVICE_UNAVAILABLE]])(
      'answers the verifier refusal %p as is',
      async (code) => {
        google.verifyIdToken.mockRejectedValueOnce(new AuthException(code))
        await expect(codeOf(signIn('google'))).resolves.toBe(code)
        expect(userRepo.findByOAuthId).not.toHaveBeenCalled()
      }
    )
  })

  describe('the tenant', () => {
    // Scenario: no tenant in the body and no resolver. Expected: the validation error password login answers, and the
    // token is not verified.
    it('requires the tenant without a resolver', async () => {
      const call = service.signInWithIdToken('google', { idToken: 'a.b.c' }, req, 'ip', 'ua')
      await expect(codeOf(call)).resolves.toBe(AUTH_ERROR_CODES.VALIDATION)
      expect(google.verifyIdToken).not.toHaveBeenCalled()
    })

    // Scenario: a resolver is configured. Expected: its tenant scopes the lookups; a body tenant is refused.
    it('takes the tenant from the resolver and refuses a body tenant', async () => {
      service = await build([google, apple], { ...OPTIONS, tenantIdResolver: () => 'from-host' })
      google.verifyIdToken.mockResolvedValue(profile('google'))
      userRepo.findByOAuthId.mockResolvedValue({ ...ACCOUNT, tenantId: 'from-host' })
      hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
      userRepo.findById.mockResolvedValue({ ...ACCOUNT, tenantId: 'from-host' })
      await service.signInWithIdToken('google', { idToken: 'a.b.c' }, req, 'ip', 'ua')
      expect(userRepo.findByOAuthId).toHaveBeenCalledWith({
        provider: 'google',
        providerId: 'google-sub',
        tenantId: 'from-host'
      })
      await expect(codeOf(signIn('google'))).resolves.toBe(AUTH_ERROR_CODES.VALIDATION)
    })
  })

  describe('an existing provider link', () => {
    // Scenario: the subject is linked; the token has no address (Apple after the first sign-in). Expected: signed in
    // through the link, the address never looked up.
    it('signs in an Apple account without an email through its subject link', async () => {
      apple.verifyIdToken.mockResolvedValue(profile('apple', { email: '', emailVerified: false }))
      userRepo.findByOAuthId.mockResolvedValue(ACCOUNT)
      hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
      userRepo.findById.mockResolvedValue(ACCOUNT)
      await expect(signIn('apple', { nonce: 'raw' })).resolves.toBe(ISSUED)
      expect(userRepo.findByEmail).not.toHaveBeenCalled()
      expect(apple.verifyIdToken).toHaveBeenCalledWith({
        idToken: 'a.b.c',
        tenantId: 'tenant-1',
        nonce: 'raw'
      })
      expect(hooks.onOAuthLogin).toHaveBeenCalledWith(
        expect.objectContaining({ provider: 'apple', email: '' }),
        expect.objectContaining({ id: 'user-1' }),
        expect.objectContaining({ tenantId: 'tenant-1', ip: '1.2.3.4', userAgent: 'App/1.0' })
      )
      expect(hooks.onOAuthLogin.mock.calls[0]?.[1]).not.toHaveProperty('passwordHash')
    })

    // Scenario: a linked account with a second factor. Expected: the MFA challenge, no tokens.
    it('answers mfaRequired for an account with MFA', async () => {
      google.verifyIdToken.mockResolvedValue(profile('google'))
      const mfa = { ...ACCOUNT, mfaEnabled: true }
      userRepo.findByOAuthId.mockResolvedValue(mfa)
      hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
      userRepo.findById.mockResolvedValue(mfa)
      tokenManager.issueMfaTempToken.mockResolvedValue('mfa-temp')
      await expect(signIn('google')).resolves.toEqual({
        mfaRequired: true,
        mfaTempToken: 'mfa-temp'
      })
      expect(tokenManager.issueMfaTempToken).toHaveBeenCalledWith(
        'user-1',
        'dashboard',
        0,
        'tenant-1'
      )
      expect(tokenManager.issueTokens).not.toHaveBeenCalled()
    })

    // Scenario: a linked account that is suspended or banned. Expected: refused with the status code, no challenge
    // and no tokens.
    it.each([
      ['SUSPENDED', AUTH_ERROR_CODES.ACCOUNT_SUSPENDED],
      ['BANNED', AUTH_ERROR_CODES.ACCOUNT_BANNED]
    ])('refuses a %s account', async (status, code) => {
      google.verifyIdToken.mockResolvedValue(profile('google'))
      const blocked = { ...ACCOUNT, status, mfaEnabled: true }
      userRepo.findByOAuthId.mockResolvedValue(blocked)
      hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
      userRepo.findById.mockResolvedValue(blocked)
      await expect(codeOf(signIn('google'))).resolves.toBe(code)
      expect(tokenManager.issueMfaTempToken).not.toHaveBeenCalled()
      expect(tokenManager.issueTokens).not.toHaveBeenCalled()
    })
  })

  describe('what onOAuthLogin is told', () => {
    // Rows 1 and 2, ID-token flow. Scenario: a subject link with and without an address, and an
    // account found by a verified address. Expected: the hook context says which, so the default
    // hook never infers it from the addresses.
    it.each([
      [
        'a subject link without an email claim',
        ACCOUNT,
        { email: '', emailVerified: false },
        { linkedBySubject: true, emailClaimed: false }
      ],
      [
        'a subject link with an email claim',
        ACCOUNT,
        {},
        { linkedBySubject: true, emailClaimed: true }
      ],
      ['an account found by address', null, {}, { linkedBySubject: false, emailClaimed: true }]
    ])('flags %s', async (_case, linked, extra, oauthLogin) => {
      apple.verifyIdToken.mockResolvedValue(profile('apple', extra))
      userRepo.findByOAuthId.mockResolvedValue(linked)
      userRepo.findByEmail.mockResolvedValue(ACCOUNT)
      hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
      userRepo.findById.mockResolvedValue(ACCOUNT)
      await signIn('apple', { nonce: 'raw' })
      expect(hooks.onOAuthLogin.mock.calls[0]?.[2]).toEqual(expect.objectContaining({ oauthLogin }))
    })

    // Row 3, ID-token flow. Scenario: the subject is linked and the token's address belongs to
    // another account. Expected: the hook is offered the subject's account; the address is never
    // looked up, so it cannot select or switch an account.
    it('never selects an account by the address when the subject is linked', async () => {
      google.verifyIdToken.mockResolvedValue(profile('google', { email: 'other@example.com' }))
      userRepo.findByOAuthId.mockResolvedValue(ACCOUNT)
      hooks.onOAuthLogin.mockResolvedValue({ action: 'reject' })
      await expect(codeOf(signIn('google'))).resolves.toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
      expect(userRepo.findByEmail).not.toHaveBeenCalled()
      expect(hooks.onOAuthLogin.mock.calls[0]?.[1]).toEqual(
        expect.objectContaining({ id: 'user-1' })
      )
      expect(userRepo.linkOAuth).not.toHaveBeenCalled()
    })

    // Row 4, ID-token flow. Scenario: a suspended account linked by subject, a token without an
    // address. Expected: the hook runs and keeps the link, then the status check refuses it.
    it('checks the status after the hook keeps a subject link', async () => {
      const blocked = { ...ACCOUNT, status: 'SUSPENDED' }
      apple.verifyIdToken.mockResolvedValue(profile('apple', { email: '', emailVerified: false }))
      userRepo.findByOAuthId.mockResolvedValue(blocked)
      hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
      userRepo.findById.mockResolvedValue(blocked)
      await expect(codeOf(signIn('apple', { nonce: 'raw' }))).resolves.toBe(
        AUTH_ERROR_CODES.ACCOUNT_SUSPENDED
      )
      expect(hooks.onOAuthLogin).toHaveBeenCalledTimes(1)
      expect(tokenManager.issueTokens).not.toHaveBeenCalled()
    })
  })

  describe('a first sign-in', () => {
    // Scenario: an Apple token without an address and no link. Expected: auth.oauth_failed; the hook never runs and
    // nothing is created.
    it('refuses an Apple first sign-in without an email', async () => {
      apple.verifyIdToken.mockResolvedValue(profile('apple', { email: '', emailVerified: false }))
      await expect(codeOf(signIn('apple', { nonce: 'raw' }))).resolves.toBe(
        AUTH_ERROR_CODES.OAUTH_FAILED
      )
      expect(hooks.onOAuthLogin).not.toHaveBeenCalled()
      expect(userRepo.createWithOAuth).not.toHaveBeenCalled()
    })

    // Scenario: a new address, the hook choosing create, the client sending the name Apple gave it. Expected: the
    // account is created from the verified profile and signed in.
    it.each([
      ['google', profile('google', { name: 'Person' })],
      ['apple', profile('apple', { name: 'Person' })]
    ])('creates a %s account through onOAuthLogin', async (provider, verified) => {
      const verifier = provider === 'google' ? google : apple
      verifier.verifyIdToken.mockResolvedValue(verified)
      hooks.onOAuthLogin.mockResolvedValue({ action: 'create' })
      userRepo.createWithOAuth.mockResolvedValue(ACCOUNT)
      await expect(signIn(provider, { nonce: 'raw' })).resolves.toBe(ISSUED)
      expect(hooks.onOAuthLogin).toHaveBeenCalledWith(verified, null, expect.anything())
      expect(userRepo.createWithOAuth).toHaveBeenCalledWith({
        email: 'person@example.com',
        name: 'Person',
        tenantId: 'tenant-1',
        emailVerified: true,
        oauthProvider: provider,
        oauthProviderId: `${provider}-sub`
      })
    })

    // Scenario: an Apple relay address on a first sign-in. Expected: the account is created with the relay address.
    it('creates an account with an Apple private relay address', async () => {
      const relay = 'abc123@privaterelay.appleid.com'
      apple.verifyIdToken.mockResolvedValue(profile('apple', { email: relay }))
      hooks.onOAuthLogin.mockResolvedValue({ action: 'create' })
      userRepo.createWithOAuth.mockResolvedValue({ ...ACCOUNT, email: relay })
      await signIn('apple', { nonce: 'raw' })
      expect(userRepo.findByEmail).toHaveBeenCalledWith({ email: relay, tenantId: 'tenant-1' })
      expect(userRepo.createWithOAuth).toHaveBeenCalledWith(
        expect.objectContaining({ email: relay, name: 'abc123' })
      )
    })

    // Scenario: no onOAuthLogin hook, then no hooks at all. Expected: auth.oauth_failed, nothing created.
    it.each([[{}], [null]])('refuses a first sign-in without the hook (%p)', async (hookValue) => {
      service = await build([google, apple], OPTIONS, hookValue)
      google.verifyIdToken.mockResolvedValue(profile('google'))
      await expect(codeOf(signIn('google'))).resolves.toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
      expect(userRepo.createWithOAuth).not.toHaveBeenCalled()
    })

    // Scenario: the hook rejects. Expected: auth.oauth_failed.
    it('refuses a sign-in the hook rejects', async () => {
      google.verifyIdToken.mockResolvedValue(profile('google'))
      hooks.onOAuthLogin.mockResolvedValue({ action: 'reject', reason: 'domain' })
      await expect(codeOf(signIn('google'))).resolves.toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
    })
  })

  describe('linking by email', () => {
    // Scenario: no subject link, the provider verified the address, an account owns it, the hook links. Expected:
    // the account is offered to the hook, linked and signed in — for both providers.
    it.each([['google'], ['apple']])(
      'links a verified %s address to the existing account',
      async (provider) => {
        const verifier = provider === 'google' ? google : apple
        verifier.verifyIdToken.mockResolvedValue(profile(provider))
        userRepo.findByEmail.mockResolvedValue(ACCOUNT)
        hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
        userRepo.findById.mockResolvedValue(ACCOUNT)
        await expect(signIn(provider, { nonce: 'raw' })).resolves.toBe(ISSUED)
        expect(hooks.onOAuthLogin.mock.calls[0]?.[1]).toEqual(
          expect.objectContaining({ id: 'user-1' })
        )
        expect(userRepo.linkOAuth).toHaveBeenCalledWith({
          id: 'user-1',
          tenantId: 'tenant-1',
          provider,
          providerId: `${provider}-sub`
        })
      }
    )

    // Scenario: no subject link and an address the provider did not verify, an account owning it. Expected: no
    // account is offered; `link` is refused with nothing to link — for both providers.
    it.each([['google'], ['apple']])('never links an unverified %s address', async (provider) => {
      const verifier = provider === 'google' ? google : apple
      verifier.verifyIdToken.mockResolvedValue(profile(provider, { emailVerified: false }))
      userRepo.findByEmail.mockResolvedValue(ACCOUNT)
      hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
      await expect(codeOf(signIn(provider, { nonce: 'raw' }))).resolves.toBe(
        AUTH_ERROR_CODES.OAUTH_FAILED
      )
      expect(hooks.onOAuthLogin.mock.calls[0]?.[1]).toBeNull()
      expect(userRepo.linkOAuth).not.toHaveBeenCalled()
    })

    // Scenario: an unverified address owned by an account, the hook choosing create. Expected: 409
    // auth.oauth_email_mismatch; no account is created over the existing address — for both providers.
    it.each([['google'], ['apple']])(
      'never creates an account over an existing address from an unverified %s token',
      async (provider) => {
        const verifier = provider === 'google' ? google : apple
        verifier.verifyIdToken.mockResolvedValue(profile(provider, { emailVerified: false }))
        userRepo.findByEmail.mockResolvedValue(ACCOUNT)
        hooks.onOAuthLogin.mockResolvedValue({ action: 'create' })
        await expect(codeOf(signIn(provider, { nonce: 'raw' }))).resolves.toBe(
          AUTH_ERROR_CODES.OAUTH_EMAIL_MISMATCH
        )
        expect(userRepo.createWithOAuth).not.toHaveBeenCalled()
      }
    )

    // Scenario: the provider verified the token's address, but the account owning it never verified
    // it, and the hook would link or create. Expected: auth.oauth_failed before the hook runs; no
    // link, no account, no session. Why: anyone can register an address they do not own and leave
    // it unverified; offering that account would hand it to the provider identity, or to whoever
    // registered it first.
    it.each([['link'], ['create']])(
      'withholds an account that never verified its address (hook: %s)',
      async (action) => {
        google.verifyIdToken.mockResolvedValue(profile('google'))
        userRepo.findByEmail.mockResolvedValue({ ...ACCOUNT, emailVerified: false })
        hooks.onOAuthLogin.mockResolvedValue({ action })
        await expect(codeOf(signIn('google'))).resolves.toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
        expect(hooks.onOAuthLogin).not.toHaveBeenCalled()
        expect(userRepo.linkOAuth).not.toHaveBeenCalled()
        expect(userRepo.createWithOAuth).not.toHaveBeenCalled()
        expect(tokenManager.issueTokens).not.toHaveBeenCalled()
      }
    )

    // Scenario: the withheld account above. Expected: one event with no fields, naming neither the
    // subject nor the address.
    it('logs the withheld account without a subject or an address', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      google.verifyIdToken.mockResolvedValue(profile('google'))
      userRepo.findByEmail.mockResolvedValue({ ...ACCOUNT, emailVerified: false })
      await expect(codeOf(signIn('google'))).resolves.toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
      expectEvent(warnSpy, 'AUTH_OAUTH_LINK_REFUSED', {}, ['google-sub', 'person@example.com'])
    })

    // Scenario: a verified address no account owns, the hook choosing link. Expected: auth.oauth_failed, nothing to
    // link.
    it('refuses a link with no account owning the address', async () => {
      google.verifyIdToken.mockResolvedValue(profile('google'))
      hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
      await expect(codeOf(signIn('google'))).resolves.toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
      expect(userRepo.findByEmail).toHaveBeenCalledWith({
        email: 'person@example.com',
        tenantId: 'tenant-1'
      })
    })
  })

  describe('an account that holds another link', () => {
    const HELD = { ...ACCOUNT, oauthProvider: 'google', oauthProviderId: 'old-sub' }

    // Scenario: the account at the address holds a Google link to another subject, and the host's
    // hook answers `link` for a Google or an Apple token. Expected: auth.oauth_failed, nothing
    // written, no session. Why: a link replaces the account's single provider slot, so it would
    // silently move the account to the new subject.
    it.each([['google'], ['apple']])(
      'refuses a %s link over another subject, whatever the hook says',
      async (provider) => {
        const verifier = provider === 'google' ? google : apple
        verifier.verifyIdToken.mockResolvedValue(profile(provider))
        userRepo.findByEmail.mockResolvedValue(HELD)
        hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
        await expect(codeOf(signIn(provider, { nonce: 'raw' }))).resolves.toBe(
          AUTH_ERROR_CODES.OAUTH_FAILED
        )
        expect(userRepo.linkOAuth).not.toHaveBeenCalled()
        expect(tokenManager.issueTokens).not.toHaveBeenCalled()
      }
    )

    // Scenario: a Google token for `google-sub`, and an account whose slot holds another provider
    // with the same subject string, or only one of the two fields. Expected: refused. Why: either
    // field alone is a link, and the provider and subject must both match.
    it.each([
      ['another provider', { oauthProvider: 'apple', oauthProviderId: 'google-sub' }],
      ['a provider without a subject', { oauthProvider: 'google', oauthProviderId: null }],
      ['a subject without a provider', { oauthProvider: null, oauthProviderId: 'google-sub' }]
    ])('refuses a link over a slot holding %s', async (_case, slot) => {
      google.verifyIdToken.mockResolvedValue(profile('google'))
      userRepo.findByEmail.mockResolvedValue({ ...ACCOUNT, ...slot })
      hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
      await expect(codeOf(signIn('google'))).resolves.toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
      expect(userRepo.linkOAuth).not.toHaveBeenCalled()
    })

    // Scenario: an account whose slot is empty, as a database may hand it back: both fields null,
    // or both empty. Expected: linked. Why: an empty slot holds no identity to move.
    it.each([
      ['null', { oauthProvider: null, oauthProviderId: null }],
      ['empty', { oauthProvider: '', oauthProviderId: '' }]
    ])('links an account whose slot is %s', async (_case, slot) => {
      google.verifyIdToken.mockResolvedValue(profile('google'))
      userRepo.findByEmail.mockResolvedValue({ ...ACCOUNT, ...slot })
      hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
      userRepo.findById.mockResolvedValue(ACCOUNT)
      await expect(signIn('google')).resolves.toBe(ISSUED)
      expect(userRepo.linkOAuth).toHaveBeenCalledTimes(1)
    })

    // Scenario: the refusal above. Expected: one event with no fields, naming neither subject nor
    // address. Why: the log must not tell which account holds which identity.
    it('logs the refused link without a subject or an address', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      google.verifyIdToken.mockResolvedValue(profile('google'))
      userRepo.findByEmail.mockResolvedValue(HELD)
      hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
      await expect(codeOf(signIn('google'))).resolves.toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
      expectEvent(warnSpy, 'AUTH_OAUTH_LINK_REFUSED', {}, [
        'old-sub',
        'google-sub',
        'person@example.com'
      ])
    })

    // Scenario: the account holds the token's own subject, and the hook answers `link`. Expected:
    // signed in, the same link written again. Why: a repeat sign-in is idempotent.
    it('keeps signing in the account that holds the same subject', async () => {
      const own = { ...ACCOUNT, oauthProvider: 'google', oauthProviderId: 'google-sub' }
      google.verifyIdToken.mockResolvedValue(profile('google'))
      userRepo.findByOAuthId.mockResolvedValue(own)
      hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
      userRepo.findById.mockResolvedValue(own)
      await expect(signIn('google')).resolves.toBe(ISSUED)
      expect(userRepo.linkOAuth).toHaveBeenCalledWith({
        id: 'user-1',
        tenantId: 'tenant-1',
        provider: 'google',
        providerId: 'google-sub'
      })
    })
  })

  describe('account creation without an address', () => {
    // Scenario: a profile without an address reaching create — a linked Apple subject whose hook asks to create.
    // Expected: auth.oauth_failed before any lookup or insert.
    it('refuses to create an account from a profile without an email', async () => {
      apple.verifyIdToken.mockResolvedValue(profile('apple', { email: '', emailVerified: false }))
      userRepo.findByOAuthId.mockResolvedValue(ACCOUNT)
      hooks.onOAuthLogin.mockResolvedValue({ action: 'create' })
      await expect(codeOf(signIn('apple', { nonce: 'raw' }))).resolves.toBe(
        AUTH_ERROR_CODES.OAUTH_FAILED
      )
      expect(userRepo.findByEmail).not.toHaveBeenCalled()
      expect(userRepo.createWithOAuth).not.toHaveBeenCalled()
    })
  })
})
