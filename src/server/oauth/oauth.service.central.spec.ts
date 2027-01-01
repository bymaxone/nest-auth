/**
 * OAuthService in the central callback mode: the flow records the host it started on, the central
 * callback leaves a handoff for that host, and the redemption signs the account in there.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { Request, Response } from 'express'

import { OAUTH_PLUGINS } from './oauth.constants'
import { partial } from './__tests__/partial'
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
import { TokenManagerService } from '../services/token-manager.service'
import { WorkspaceInvitationAcceptService } from '../services/workspace-invitation-accept.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const STATE = 'c'.repeat(64)
const ORIGIN = 'https://app.example.com'
const USER = {
  id: 'user-1',
  email: 'u@example.com',
  name: 'U',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  mfaEnabled: false,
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

async function build(
  oauth: Record<string, unknown> = {},
  central: Record<string, unknown> | null = {}
): Promise<OAuthService> {
  const options = {
    tenants: { mode: 'off' },
    sessions: { enabled: false },
    secureCookies: true,
    routePrefix: 'auth',
    blockedStatuses: ['BANNED'],
    emailVerification: { required: false },
    registration: 'open',
    oauth: {
      ...oauth,
      ...(central === null
        ? {}
        : {
            centralCallback: {
              enabled: true,
              allowedHosts: ['app.example.com'],
              handoffTtlSeconds: 45,
              handoffPath: '/auth/oauth/handoff',
              ...central
            }
          })
    }
  }
  const module = await Test.createTestingModule({
    providers: [
      OAuthService,
      { provide: OAUTH_PLUGINS, useValue: [plugin] },
      { provide: GUARDED_USER_REPOSITORY, useValue: users },
      hooksRefProvider(hooks),
      { provide: AuthRedisService, useValue: redis },
      { provide: TokenManagerService, useValue: tokens },
      { provide: SessionService, useValue: sessions },
      { provide: BYMAX_AUTH_OPTIONS, useValue: options },
      { provide: WorkspaceInvitationAcceptService, useValue: accepts }
    ]
  }).compile()
  return module.get(OAuthService)
}

function stored(extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    provider: 'google',
    tenantId: 'tenant-1',
    codeVerifier: 'v',
    originHost: ORIGIN,
    ...extra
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

const req = (host: string, protocol = 'https'): Request =>
  ({ headers: {}, protocol, host }) as Request
const res = (): Response =>
  partial<Response>({ cookie: jest.fn(), redirect: jest.fn(), setHeader: jest.fn() })

describe('OAuthService in the central callback mode', () => {
  let warn: jest.SpyInstance

  beforeEach(() => {
    jest.resetAllMocks()
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    plugin.authorizeUrl.mockImplementation((s: string) => `https://idp.example/a?state=${s}`)
    plugin.exchangeCode.mockResolvedValue({ access_token: 'at' })
    plugin.fetchProfile.mockResolvedValue(PROFILE)
    users.findByOAuthId.mockResolvedValue(null)
    users.findByEmail.mockResolvedValue(null)
    users.createWithOAuth.mockResolvedValue(USER)
    hooks.onOAuthLogin.mockResolvedValue({ action: 'create' })
    tokens.readEpoch.mockResolvedValue(3)
    redis.set.mockResolvedValue(undefined)
    redis.setIfAbsent.mockResolvedValue(true)
    accepts.judgeNewAccount.mockResolvedValue(false)
  })

  describe('starting a flow', () => {
    it('records the origin the request came to', async () => {
      const service = await build()
      await service.initiateOAuth('google', 'tenant-1', req('app.example.com'), res())
      const [, value] = redis.set.mock.calls[0] as [string, string]
      expect(JSON.parse(value)).toMatchObject({ originHost: ORIGIN })
    })

    it('refuses a host the list does not allow, before anything is stored', async () => {
      const service = await build()
      const response = res()
      const code = await codeOf(
        service.initiateOAuth('google', 'tenant-1', req('evil.example.net'), response)
      )
      expect(code).toBe(AUTH_ERROR_CODES.OAUTH_ORIGIN_NOT_ALLOWED)
      expect(redis.set).not.toHaveBeenCalled()
      expect(response.redirect).not.toHaveBeenCalled()
      const logged = JSON.stringify(warn.mock.calls)
      expect(logged).toContain('AUTH_OAUTH_ORIGIN_REFUSED')
      expect(logged).toContain('not_allowed')
      expect(logged).not.toContain('evil.example.net')
    })

    it('logs host_check_failed and then not_allowed when the host function fails at the start', async () => {
      const service = await build({}, { isAllowedHost: () => Promise.reject(new Error('down')) })
      const code = await codeOf(
        service.initiateOAuth('google', 'tenant-1', req('other.example.net'), res())
      )
      expect(code).toBe(AUTH_ERROR_CODES.OAUTH_ORIGIN_NOT_ALLOWED)
      const reasons = warn.mock.calls.map(([entry]) => (entry as { reason?: string }).reason)
      expect(reasons).toEqual(['host_check_failed', 'not_allowed'])
    })

    it('records no origin when the mode is off', async () => {
      const service = await build({}, null)
      await service.initiateOAuth('google', 'tenant-1', req('anything.example'), res())
      const [, value] = redis.set.mock.calls[0] as [string, string]
      expect(JSON.parse(value)).not.toHaveProperty('originHost')
    })

    it('records no origin when the mode is configured but off', async () => {
      const service = await build({}, { enabled: false })
      await service.initiateOAuth('google', 'tenant-1', req('anything.example'), res())
      const [, value] = redis.set.mock.calls[0] as [string, string]
      expect(JSON.parse(value)).not.toHaveProperty('originHost')
    })
  })

  describe('the central callback', () => {
    it('answers the origin address at the handoff path the host wrote', async () => {
      const service = await build({}, { handoffPath: '/api/v2/auth/oauth/handoff' })
      redis.getdel.mockResolvedValue(stored())

      const location = await service.handleCentralCallback('google', 'code', STATE, CLIENT)

      const [address, code] = location.split('?code=')
      expect(address).toBe(`${ORIGIN}/api/v2/auth/oauth/handoff`)
      expect(code).toMatch(/^[0-9a-f]{64}$/)
    })

    it('leaves a handoff and answers the origin address, signing nobody in', async () => {
      const service = await build()
      redis.getdel.mockResolvedValue(stored())

      const location = await service.handleCentralCallback('google', 'code', STATE, CLIENT)

      const [key, value, ttl] = redis.setIfAbsent.mock.calls[0] as [string, string, number]
      const code = location.slice(location.indexOf('code=') + 5)
      expect(location).toBe(`${ORIGIN}/auth/oauth/handoff?code=${code}`)
      expect(key).toBe(`oh:${sha256(code)}`)
      expect(ttl).toBe(45)
      expect(JSON.parse(value)).toMatchObject({
        userId: 'user-1',
        tenantId: 'tenant-1',
        originHost: ORIGIN,
        stateHash: sha256(STATE),
        epoch: 3,
        created: true
      })
      expect(tokens.issueTokens).not.toHaveBeenCalled()
      expect(sessions.createSession).not.toHaveBeenCalled()
      expect(hooks.afterLogin).not.toHaveBeenCalled()
      expect(users.updateLastLogin).not.toHaveBeenCalled()
    })

    it('exchanges the code with the verifier the state record holds, and with no other', async () => {
      const service = await build()
      redis.getdel.mockResolvedValue(stored({ codeVerifier: 'verifier-from-the-record' }))

      await service.handleCentralCallback('google', 'provider-code', STATE, CLIENT)

      expect(plugin.exchangeCode).toHaveBeenCalledTimes(1)
      expect(plugin.exchangeCode).toHaveBeenCalledWith('provider-code', 'verifier-from-the-record')
    })

    it('refuses a state written before the upgrade, which holds no origin', async () => {
      const service = await build()
      redis.getdel.mockResolvedValue(
        JSON.stringify({ provider: 'google', tenantId: 'tenant-1', codeVerifier: 'v' })
      )
      expect(await codeOf(service.handleCentralCallback('google', 'code', STATE, CLIENT))).toBe(
        AUTH_ERROR_CODES.OAUTH_FAILED
      )
      expect(plugin.exchangeCode).not.toHaveBeenCalled()
    })

    it('refuses an origin the list has dropped since the flow began, without calling the provider', async () => {
      const service = await build({}, { allowedHosts: ['other.example.com'] })
      redis.getdel.mockResolvedValue(stored())
      expect(await codeOf(service.handleCentralCallback('google', 'code', STATE, CLIENT))).toBe(
        AUTH_ERROR_CODES.OAUTH_FAILED
      )
      expect(plugin.exchangeCode).not.toHaveBeenCalled()
      expect(JSON.stringify(warn.mock.calls)).toContain('origin_not_allowed')
    })

    it('refuses a stored origin that is not an address', async () => {
      const service = await build()
      redis.getdel.mockResolvedValue(stored({ originHost: 'not an address' }))
      expect(await codeOf(service.handleCentralCallback('google', 'code', STATE, CLIENT))).toBe(
        AUTH_ERROR_CODES.OAUTH_FAILED
      )
    })

    it('spends the state and refuses when the provider sent no code, without an error redirect', async () => {
      const service = await build()
      redis.getdel.mockResolvedValue(stored())
      expect(await codeOf(service.handleCentralCallback('google', undefined, STATE, CLIENT))).toBe(
        AUTH_ERROR_CODES.OAUTH_FAILED
      )
      expect(redis.getdel).toHaveBeenCalledTimes(1)
      expect(plugin.exchangeCode).not.toHaveBeenCalled()
    })

    it('sends a failure to the origin error page when one is configured', async () => {
      const service = await build({ errorRedirectUrl: '/login?x=1' })
      redis.getdel.mockResolvedValue(stored())
      const location = await service.handleCentralCallback('google', undefined, STATE, CLIENT)
      expect(location).toBe(`${ORIGIN}/login?x=1&error=oauth_failed`)
    })

    it('sends a refused account to the origin error page too', async () => {
      const service = await build({ errorRedirectUrl: '/login' })
      redis.getdel.mockResolvedValue(stored())
      users.createWithOAuth.mockResolvedValue({ ...USER, status: 'BANNED' })
      const location = await service.handleCentralCallback('google', 'code', STATE, CLIENT)
      expect(location.startsWith(`${ORIGIN}/login?error=`)).toBe(true)
      expect(redis.setIfAbsent).not.toHaveBeenCalled()
    })

    it('lets a store failure through when it is not an authentication failure', async () => {
      const service = await build({ errorRedirectUrl: '/login' })
      redis.getdel.mockResolvedValue(stored())
      const failure = new Error('redis down')
      redis.setIfAbsent.mockRejectedValue(failure)
      await expect(service.handleCentralCallback('google', 'code', STATE, CLIENT)).rejects.toBe(
        failure
      )
    })

    it('answers an authentication failure as it is when no error page is configured', async () => {
      const service = await build()
      redis.getdel.mockResolvedValue(stored())
      users.createWithOAuth.mockResolvedValue({ ...USER, status: 'BANNED' })
      expect(await codeOf(service.handleCentralCallback('google', 'code', STATE, CLIENT))).toBe(
        AUTH_ERROR_CODES.ACCOUNT_BANNED
      )
    })

    it('refuses for a provider the state was not minted for', async () => {
      const service = await build()
      redis.getdel.mockResolvedValue(stored({ provider: 'github' }))
      expect(await codeOf(service.handleCentralCallback('google', 'code', STATE, CLIENT))).toBe(
        AUTH_ERROR_CODES.OAUTH_FAILED
      )
    })
  })

  describe('the handoff', () => {
    it('hands the code to the redeemer, which refuses it while the mode is off', async () => {
      const service = await build({}, null)

      expect(
        await codeOf(
          service.redeemHandoff('f'.repeat(64), req('app.example.com'), undefined, CLIENT)
        )
      ).toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
      expect(redis.getdel).not.toHaveBeenCalled()
    })
  })
})
