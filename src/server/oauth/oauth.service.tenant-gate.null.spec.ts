/**
 * @fileoverview The OAuth service built with no tenant gate. In `enforce` every site that asks the gate
 * about a tenant refuses with `FEATURE_NOT_CONFIGURED` before it spends or writes anything; in `observe`
 * and `off` the same flows go on as they did before.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { Request, Response } from 'express'

import { OAUTH_ID_TOKEN_VERIFIERS, OAUTH_PLUGINS } from './oauth.constants'
import { OAuthCallbackFlow } from './oauth-callback-flow'
import { partial } from './__tests__/partial'
import { OAuthService } from './oauth.service'
import { BYMAX_AUTH_OPTIONS, GUARDED_USER_REPOSITORY } from '../bymax-auth.constants'
import { sha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import type { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { SessionService } from '../services/session.service'
import { TokenDeliveryService } from '../services/token-delivery.service'
import { TokenManagerService } from '../services/token-manager.service'
import { WorkspaceInvitationAcceptService } from '../services/workspace-invitation-accept.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

type Mode = 'off' | 'observe' | 'enforce'

const STATE = 'c'.repeat(64)
const CODE = 'h'.repeat(64)
const ORIGIN = 'https://app.example.com'
const TENANT = 'tenant-1'
const USER = {
  id: 'user-1',
  email: 'u@example.com',
  name: 'U',
  role: 'member',
  status: 'active',
  tenantId: TENANT,
  emailVerified: true,
  mfaEnabled: true,
  passwordHash: null,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}
const PROFILE = {
  provider: 'google',
  providerId: 'g-1',
  email: 'u@example.com',
  emailVerified: true,
  name: 'U'
}
const CLIENT = { ip: '1.2.3.4', userAgent: 'jest', headers: {} }
const STOP = new Error('stop after tenant')

const plugin = {
  name: 'google',
  authorizeUrl: jest.fn(),
  exchangeCode: jest.fn(),
  fetchProfile: jest.fn()
}
const verifier = { name: 'google', verifyIdToken: jest.fn() }
const users = {
  updateLastLogin: jest.fn(),
  findByOAuthId: jest.fn(),
  findByEmail: jest.fn(),
  createWithOAuth: jest.fn(),
  linkOAuth: jest.fn(),
  findById: jest.fn()
}
const hooks = { onOAuthLogin: jest.fn(), afterLogin: jest.fn() }
const redis = { set: jest.fn(), getdel: jest.fn(), setIfAbsent: jest.fn() }
const tokens = { readEpoch: jest.fn(), issueTokens: jest.fn(), issueMfaTempToken: jest.fn() }
const sessions = { createSession: jest.fn() }
const accepts = {
  prepareOAuth: jest.fn(),
  judgeNewAccount: jest.fn(),
  completeOAuth: jest.fn(),
  announceCreated: jest.fn()
}

/** The service and the flow, built with no TenantGateService over the given mode. */
async function build(
  mode: Mode,
  withResolver = false,
  central = true
): Promise<{ service: OAuthService; flow: OAuthCallbackFlow }> {
  const options = {
    tenants: { mode, reservedLabels: [], cacheTtlSeconds: 0, minDeletionDelayDays: 1 },
    ...(withResolver ? { tenantIdResolver: () => TENANT } : {}),
    sessions: { enabled: false },
    secureCookies: true,
    cookies: { sameSite: 'lax', mfaTempCookiePath: '/auth' },
    routePrefix: 'auth',
    blockedStatuses: ['BANNED'],
    emailVerification: { required: false },
    registration: 'open',
    oauth: {
      errorRedirectUrl: '/login',
      centralCallback: {
        enabled: central,
        allowedHosts: ['app.example.com'],
        handoffTtlSeconds: 45,
        handoffPath: '/auth/oauth/handoff'
      }
    }
  }
  const module = await Test.createTestingModule({
    providers: [
      OAuthService,
      OAuthCallbackFlow,
      { provide: OAUTH_PLUGINS, useValue: [plugin] },
      { provide: OAUTH_ID_TOKEN_VERIFIERS, useValue: [verifier] },
      { provide: GUARDED_USER_REPOSITORY, useValue: users },
      hooksRefProvider(hooks),
      { provide: AuthRedisService, useValue: redis },
      { provide: TokenManagerService, useValue: tokens },
      { provide: SessionService, useValue: sessions },
      { provide: TokenDeliveryService, useValue: {} },
      { provide: BYMAX_AUTH_OPTIONS, useValue: options },
      { provide: WorkspaceInvitationAcceptService, useValue: accepts }
    ]
  }).compile()
  return { service: module.get(OAuthService), flow: module.get(OAuthCallbackFlow) }
}

function stored(extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ provider: 'google', tenantId: TENANT, codeVerifier: 'v', ...extra })
}

function handoffRecord(): string {
  return JSON.stringify({
    v: 1,
    userId: 'user-1',
    tenantId: TENANT,
    provider: 'google',
    originHost: ORIGIN,
    stateHash: sha256(STATE),
    epoch: 3,
    created: false,
    oauthLogin: { linkedBySubject: true, emailClaimed: true }
  })
}

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise
  } catch (error) {
    return ((error as AuthException).getResponse() as { error: { code: string } }).error.code
  }
  return undefined
}

const request = (): Request =>
  partial<Request>({ protocol: 'https', host: 'app.example.com', headers: {}, ip: '1.2.3.4' })
const handoffRequest = (): Request =>
  partial<Request>({
    protocol: 'https',
    host: 'app.example.com',
    headers: {},
    cookies: { oauth_state: STATE },
    ip: '1.2.3.4'
  })
const response = (): Response =>
  partial<Response>({
    cookie: jest.fn(),
    redirect: jest.fn(),
    clearCookie: jest.fn(),
    setHeader: jest.fn()
  })
const idToken = { idToken: 'token', nonce: 'n'.repeat(43) }

describe('the OAuth service with no tenant gate', () => {
  beforeEach(() => {
    jest.resetAllMocks()
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    plugin.exchangeCode.mockResolvedValue({ access_token: 'at' })
    plugin.fetchProfile.mockResolvedValue(PROFILE)
    plugin.authorizeUrl.mockReturnValue('https://provider.example/authorize')
    verifier.verifyIdToken.mockRejectedValue(STOP)
    users.findByOAuthId.mockResolvedValue(USER)
    users.findById.mockResolvedValue(USER)
    hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
    tokens.readEpoch.mockResolvedValue(3)
    tokens.issueMfaTempToken.mockResolvedValue('temp-token')
    redis.set.mockResolvedValue(undefined)
    redis.setIfAbsent.mockResolvedValue(true)
    accepts.judgeNewAccount.mockResolvedValue(false)
  })

  describe('the ordinary callback', () => {
    it('refuses with FEATURE_NOT_CONFIGURED before the code is exchanged in enforce', async () => {
      // Scenario: a stored flow for a tenant, tenants.mode 'enforce', no gate.
      // Expected: FEATURE_NOT_CONFIGURED; the provider is not asked and no account is read.
      const { service } = await build('enforce')
      redis.getdel.mockResolvedValue(stored())

      expect(
        await codeOf(service.handleCallback('google', 'code', STATE, STATE, '1.2.3.4', 'jest', {}))
      ).toBe(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)

      expect(plugin.exchangeCode).not.toHaveBeenCalled()
      expect(users.findByOAuthId).not.toHaveBeenCalled()
    })

    it.each(['off', 'observe'] as const)('exchanges the code when the mode is %s', async (mode) => {
      // Scenario: the same flow with no gate and a non-enforce mode.
      // Expected: the provider is asked and the flow goes on.
      const { service } = await build(mode)
      redis.getdel.mockResolvedValue(stored())

      expect(
        await codeOf(service.handleCallback('google', 'code', STATE, STATE, '1.2.3.4', 'jest', {}))
      ).toBeUndefined()

      expect(plugin.exchangeCode).toHaveBeenCalledTimes(1)
    })
  })

  describe('the central callback', () => {
    it('answers the error redirect and leaves no handoff behind in enforce', async () => {
      // Scenario: a stored central flow, tenants.mode 'enforce', no gate.
      // Expected: the error redirect carries feature_not_configured; no code exchange, no handoff write.
      const { service } = await build('enforce')
      redis.getdel.mockResolvedValue(stored({ originHost: ORIGIN }))

      const location = await service.handleCentralCallback('google', 'code', STATE, CLIENT)

      expect(location).toBe(`${ORIGIN}/login?error=feature_not_configured`)
      expect(plugin.exchangeCode).not.toHaveBeenCalled()
      expect(redis.setIfAbsent).not.toHaveBeenCalled()
    })

    it.each(['off', 'observe'] as const)(
      'answers the handoff location when the mode is %s',
      async (mode) => {
        // Scenario: the same flow with no gate and a non-enforce mode.
        // Expected: the browser is sent to the handoff route.
        const { service } = await build(mode)
        redis.getdel.mockResolvedValue(stored({ originHost: ORIGIN }))

        const location = await service.handleCentralCallback('google', 'code', STATE, CLIENT)

        expect(location).toContain(`${ORIGIN}/auth/oauth/handoff?code=`)
      }
    )
  })

  describe('the handoff', () => {
    it('refuses with FEATURE_NOT_CONFIGURED before the account is read in enforce', async () => {
      // Scenario: a redeemable handoff, tenants.mode 'enforce', no gate.
      // Expected: FEATURE_NOT_CONFIGURED after the code is spent; no account read, no session step.
      const { service } = await build('enforce')
      redis.getdel.mockResolvedValue(handoffRecord())

      expect(
        await codeOf(
          service.redeemHandoff(CODE, handoffRequest(), STATE, { ip: '1.2.3.4', userAgent: 'jest' })
        )
      ).toBe(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)

      expect(users.findById).not.toHaveBeenCalled()
      expect(tokens.issueMfaTempToken).not.toHaveBeenCalled()
    })

    it.each(['off', 'observe'] as const)(
      'signs the account in when the mode is %s',
      async (mode) => {
        // Scenario: the same handoff with no gate and a non-enforce mode.
        // Expected: the sign-in goes on to the MFA challenge.
        const { service } = await build(mode)
        redis.getdel.mockResolvedValue(handoffRecord())

        await expect(
          service.redeemHandoff(CODE, handoffRequest(), STATE, { ip: '1.2.3.4', userAgent: 'jest' })
        ).resolves.toMatchObject({ mfaRequired: true })
      }
    )
  })

  describe('the sites that resolve their own tenant', () => {
    it('refuses initiateOAuth before the state is stored in enforce', async () => {
      // Scenario: a resolver that names a tenant, tenants.mode 'enforce', no gate.
      // Expected: FEATURE_NOT_CONFIGURED; no state written and no redirect sent.
      const { service } = await build('enforce', true, false)
      const res = response()

      expect(await codeOf(service.initiateOAuth('google', undefined, request(), res))).toBe(
        AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
      )

      expect(redis.set).not.toHaveBeenCalled()
      expect(res.redirect).not.toHaveBeenCalled()
    })

    it.each(['off', 'observe'] as const)(
      'stores the state and redirects when the mode is %s',
      async (mode) => {
        // Scenario: the same resolver with no gate and a non-enforce mode.
        // Expected: the state is stored and the browser is redirected.
        const { service } = await build(mode, true, false)
        const res = response()

        await service.initiateOAuth('google', undefined, request(), res)

        expect(redis.set).toHaveBeenCalledTimes(1)
        expect(res.redirect).toHaveBeenCalledTimes(1)
      }
    )

    it('refuses issueIdTokenNonce before a nonce is minted in enforce', async () => {
      // Scenario: a resolver that names a tenant, tenants.mode 'enforce', no gate.
      // Expected: FEATURE_NOT_CONFIGURED; nothing is written to the store.
      const { service } = await build('enforce', true)

      expect(await codeOf(service.issueIdTokenNonce('google', undefined, request()))).toBe(
        AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
      )

      expect(redis.set).not.toHaveBeenCalled()
      expect(redis.setIfAbsent).not.toHaveBeenCalled()
    })

    it.each(['off', 'observe'] as const)('mints a nonce when the mode is %s', async (mode) => {
      // Scenario: the same resolver with no gate and a non-enforce mode.
      // Expected: a nonce is answered.
      const { service } = await build(mode, true)

      await expect(service.issueIdTokenNonce('google', undefined, request())).resolves.toEqual({
        nonce: expect.any(String),
        expiresIn: expect.any(Number)
      })
    })

    it('refuses signInWithIdToken before the token is verified in enforce', async () => {
      // Scenario: a resolver that names a tenant, tenants.mode 'enforce', no gate.
      // Expected: FEATURE_NOT_CONFIGURED; the ID token is not verified and no account is read.
      const { service } = await build('enforce', true)

      expect(
        await codeOf(service.signInWithIdToken('google', idToken, request(), '1.2.3.4', 'jest'))
      ).toBe(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)

      expect(verifier.verifyIdToken).not.toHaveBeenCalled()
      expect(users.findByOAuthId).not.toHaveBeenCalled()
    })

    it.each(['off', 'observe'] as const)(
      'verifies the ID token when the mode is %s',
      async (mode) => {
        // Scenario: the same resolver with no gate and a non-enforce mode.
        // Expected: the flow reaches the verifier.
        const { service } = await build(mode, true)

        await expect(
          service.signInWithIdToken('google', idToken, request(), '1.2.3.4', 'jest')
        ).rejects.toBe(STOP)

        expect(verifier.verifyIdToken).toHaveBeenCalledTimes(1)
      }
    )
  })
})
