/**
 * @fileoverview The tenant gate at the OAuth callbacks and the handoff, with a real gate over a real
 * registry: an unusable tenant is refused before the provider is asked for anything, a refusal reaches the
 * browser as the route answers any refusal, and `observe` counts what `enforce` would refuse.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { Request, Response } from 'express'

import { OAUTH_PLUGINS } from './oauth.constants'
import { OAuthCallbackFlow } from './oauth-callback-flow'
import { partial } from './__tests__/partial'
import {
  brokenRegistry,
  gateOptions,
  realGate,
  TENANT_ID,
  type RealGate,
  type TenantStatus
} from './__tests__/real-tenant-gate'
import { OAuthService } from './oauth.service'
import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { sha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import type { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { SessionService } from '../services/session.service'
import { TenantGateService } from '../services/tenant-gate.service'
import { TokenDeliveryService } from '../services/token-delivery.service'
import { TokenManagerService } from '../services/token-manager.service'
import { WorkspaceInvitationAcceptService } from '../services/workspace-invitation-accept.service'
import type { ITenantRegistry } from '../interfaces/tenant-registry.interface'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const STATE = 'c'.repeat(64)
const CODE = 'h'.repeat(64)
const ORIGIN = 'https://app.example.com'
const USER = {
  id: 'user-1',
  email: 'u@example.com',
  name: 'U',
  role: 'member',
  status: 'active',
  tenantId: TENANT_ID,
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

const plugin = {
  name: 'google',
  authorizeUrl: jest.fn(),
  exchangeCode: jest.fn(),
  fetchProfile: jest.fn()
}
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

interface Built {
  readonly service: OAuthService
  readonly flow: OAuthCallbackFlow
  readonly gate: RealGate
}

async function build(
  mode: 'observe' | 'enforce',
  status: TenantStatus = 'active',
  registry?: ITenantRegistry,
  errorRedirectUrl: string | null = '/login',
  central = true
): Promise<Built> {
  const gateOpts = gateOptions(mode, false)
  const gate = await realGate(gateOpts, status, registry)
  const options = {
    ...gateOpts,
    sessions: { enabled: false },
    secureCookies: true,
    cookies: { sameSite: 'lax', mfaTempCookiePath: '/auth' },
    routePrefix: 'auth',
    blockedStatuses: ['BANNED'],
    emailVerification: { required: false },
    registration: 'open',
    oauth: {
      ...(errorRedirectUrl === null ? {} : { errorRedirectUrl }),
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
      { provide: GUARDED_USER_REPOSITORY, useValue: users },
      hooksRefProvider(hooks),
      { provide: AuthRedisService, useValue: redis },
      { provide: TokenManagerService, useValue: tokens },
      { provide: SessionService, useValue: sessions },
      { provide: TokenDeliveryService, useValue: {} },
      { provide: BYMAX_AUTH_OPTIONS, useValue: options },
      { provide: TenantGateService, useValue: gate.gate },
      { provide: WorkspaceInvitationAcceptService, useValue: accepts }
    ]
  }).compile()
  return { service: module.get(OAuthService), flow: module.get(OAuthCallbackFlow), gate }
}

function stored(extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    provider: 'google',
    tenantId: TENANT_ID,
    codeVerifier: 'v',
    ...extra
  })
}

function handoffRecord(tenantId = TENANT_ID): string {
  return JSON.stringify({
    v: 1,
    userId: 'user-1',
    tenantId,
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

const handoffRequest = (): Request =>
  partial<Request>({
    protocol: 'https',
    host: 'app.example.com',
    headers: {},
    cookies: { oauth_state: STATE },
    ip: '1.2.3.4'
  })
const callbackQuery = { code: 'provider-code', state: STATE }
const response = (): Response =>
  partial<Response>({ cookie: jest.fn(), redirect: jest.fn(), clearCookie: jest.fn() })

describe('the tenant gate at the OAuth callbacks and the handoff', () => {
  let log: jest.SpyInstance

  beforeEach(() => {
    jest.resetAllMocks()
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    plugin.exchangeCode.mockResolvedValue({ access_token: 'at' })
    plugin.fetchProfile.mockResolvedValue(PROFILE)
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
    it.each([
      ['a suspended tenant', 'suspended', TENANT_ID, AUTH_ERROR_CODES.TENANT_SUSPENDED],
      ['an unknown tenant', 'active', 'ghost', AUTH_ERROR_CODES.TENANT_NOT_FOUND]
    ] as const)(
      'refuses %s in enforce mode before the code is exchanged',
      async (_name, status, tenantId, expected) => {
        const { service } = await build('enforce', status)
        redis.getdel.mockResolvedValue(stored({ tenantId }))

        const code = await codeOf(
          service.handleCallback('google', 'code', STATE, STATE, '1.2.3.4', 'jest', {})
        )

        expect(code).toBe(expected)
        expect(plugin.exchangeCode).not.toHaveBeenCalled()
        expect(users.findByOAuthId).not.toHaveBeenCalled()
      }
    )

    it('refuses with the registry-unavailable code when the registry cannot answer, before the code is exchanged', async () => {
      const { service } = await build('enforce', 'active', await brokenRegistry())
      redis.getdel.mockResolvedValue(stored())

      const code = await codeOf(
        service.handleCallback('google', 'code', STATE, STATE, '1.2.3.4', 'jest', {})
      )

      expect(code).toBe(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE)
      expect(plugin.exchangeCode).not.toHaveBeenCalled()
    })

    it('lets a suspended tenant through in observe mode and counts it once', async () => {
      const { service, gate } = await build('observe', 'suspended')
      redis.getdel.mockResolvedValue(stored())

      const code = await codeOf(
        service.handleCallback('google', 'code', STATE, STATE, '1.2.3.4', 'jest', {})
      )

      expect(code).toBeUndefined()
      expect(plugin.exchangeCode).toHaveBeenCalledTimes(1)
      expect(gate.tally.snapshot().tenantRefusals.suspended_observed).toBe(1)
      expect(JSON.stringify(log.mock.calls)).toContain('AUTH_TENANT_UNUSABLE')
    })

    it('counts nothing for an active tenant', async () => {
      const { service, gate } = await build('enforce')
      redis.getdel.mockResolvedValue(stored())

      await service.handleCallback('google', 'code', STATE, STATE, '1.2.3.4', 'jest', {})

      expect(plugin.exchangeCode).toHaveBeenCalledTimes(1)
      expect(Object.values(gate.tally.snapshot().tenantRefusals).every((n) => n === 0)).toBe(true)
    })

    it('answers the error redirect with the tenant code, the auth prefix dropped', async () => {
      const { flow } = await build('enforce', 'suspended', undefined, '/login', false)
      redis.getdel.mockResolvedValue(stored())
      const res = response()

      await flow.callback('google', callbackQuery, handoffRequest(), res)

      expect(res.redirect).toHaveBeenCalledWith('/login?error=tenant_suspended')
    })

    it('answers the error redirect with tenant_registry_unavailable when the registry is down', async () => {
      const { flow } = await build('enforce', 'active', await brokenRegistry(), '/login', false)
      redis.getdel.mockResolvedValue(stored())
      const res = response()

      await flow.callback('google', callbackQuery, handoffRequest(), res)

      expect(res.redirect).toHaveBeenCalledWith('/login?error=tenant_registry_unavailable')
    })
  })

  describe('the central callback', () => {
    it('refuses a suspended tenant before the code is exchanged, through the error redirect', async () => {
      const { service } = await build('enforce', 'suspended')
      redis.getdel.mockResolvedValue(stored({ originHost: ORIGIN }))

      const location = await service.handleCentralCallback('google', 'code', STATE, CLIENT)

      expect(location).toBe(`${ORIGIN}/login?error=tenant_suspended`)
      expect(plugin.exchangeCode).not.toHaveBeenCalled()
      expect(redis.setIfAbsent).not.toHaveBeenCalled()
    })

    it('answers tenant_not_found through the error redirect for an unknown tenant', async () => {
      const { service } = await build('enforce')
      redis.getdel.mockResolvedValue(stored({ originHost: ORIGIN, tenantId: 'ghost' }))

      const location = await service.handleCentralCallback('google', 'code', STATE, CLIENT)

      expect(location).toBe(`${ORIGIN}/login?error=tenant_not_found`)
      expect(plugin.exchangeCode).not.toHaveBeenCalled()
    })

    it('rethrows the tenant refusal when no error redirect is configured', async () => {
      const { service } = await build('enforce', 'suspended', undefined, null)
      redis.getdel.mockResolvedValue(stored({ originHost: ORIGIN }))

      const code = await codeOf(service.handleCentralCallback('google', 'code', STATE, CLIENT))

      expect(code).toBe(AUTH_ERROR_CODES.TENANT_SUSPENDED)
      expect(plugin.exchangeCode).not.toHaveBeenCalled()
    })

    it('looks the tenant up only when the provider sent a code', async () => {
      const { service, gate } = await build('enforce', 'suspended')
      redis.getdel.mockResolvedValue(stored({ originHost: ORIGIN }))
      const lookup = jest.spyOn(gate.gate, 'assertUsable')

      const location = await service.handleCentralCallback('google', undefined, STATE, CLIENT)

      expect(location).toBe(`${ORIGIN}/login?error=oauth_failed`)
      expect(lookup).not.toHaveBeenCalled()
    })

    it('answers the handoff location for a suspended tenant in observe mode and counts it once', async () => {
      const { service, gate } = await build('observe', 'suspended')
      redis.getdel.mockResolvedValue(stored({ originHost: ORIGIN }))

      const location = await service.handleCentralCallback('google', 'code', STATE, CLIENT)

      expect(location).toContain(`${ORIGIN}/auth/oauth/handoff?code=`)
      expect(gate.tally.snapshot().tenantRefusals.suspended_observed).toBe(1)
    })
  })

  describe('the handoff, through the service the module builds', () => {
    it.each([
      ['a suspended tenant', 'suspended', TENANT_ID, AUTH_ERROR_CODES.TENANT_SUSPENDED],
      ['an unknown tenant', 'active', 'ghost', AUTH_ERROR_CODES.TENANT_NOT_FOUND]
    ] as const)(
      'refuses %s in enforce mode after the code is spent and before the account is read',
      async (_name, status, tenantId, expected) => {
        const { service } = await build('enforce', status)
        redis.getdel.mockResolvedValue(handoffRecord(tenantId))

        const code = await codeOf(
          service.redeemHandoff(CODE, handoffRequest(), STATE, { ip: '1.2.3.4', userAgent: 'jest' })
        )

        expect(code).toBe(expected)
        expect(redis.getdel).toHaveBeenCalledTimes(1)
        expect(users.findById).not.toHaveBeenCalled()
        expect(tokens.issueMfaTempToken).not.toHaveBeenCalled()
      }
    )

    it('signs in a suspended tenant in observe mode and counts it once', async () => {
      const { service, gate } = await build('observe', 'suspended')
      redis.getdel.mockResolvedValue(handoffRecord())

      const result = await service.redeemHandoff(CODE, handoffRequest(), STATE, {
        ip: '1.2.3.4',
        userAgent: 'jest'
      })

      expect(result).toMatchObject({ mfaRequired: true })
      expect(gate.tally.snapshot().tenantRefusals.suspended_observed).toBe(1)
    })

    it('answers oauth_failed without a lookup when a proof fails', async () => {
      const { service, gate } = await build('enforce', 'suspended')
      redis.getdel.mockResolvedValue(handoffRecord())
      const lookup = jest.spyOn(gate.gate, 'assertUsable')

      const code = await codeOf(
        service.redeemHandoff(CODE, handoffRequest(), 'wrong-cookie', {
          ip: '1.2.3.4',
          userAgent: 'jest'
        })
      )

      expect(code).toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
      expect(lookup).not.toHaveBeenCalled()
    })

    it('redirects with the tenant code when an error redirect is configured', async () => {
      const { flow } = await build('enforce', 'suspended')
      redis.getdel.mockResolvedValue(handoffRecord())
      const res = response()

      await flow.handoff(CODE, handoffRequest(), res)

      expect(res.redirect).toHaveBeenCalledWith('/login?error=tenant_suspended')
    })

    it('answers the tenant refusal itself when no error redirect is configured', async () => {
      const { flow } = await build('enforce', 'suspended', undefined, null)
      redis.getdel.mockResolvedValue(handoffRecord())

      const code = await codeOf(flow.handoff(CODE, handoffRequest(), response()))

      expect(code).toBe(AUTH_ERROR_CODES.TENANT_SUSPENDED)
    })
  })
})
