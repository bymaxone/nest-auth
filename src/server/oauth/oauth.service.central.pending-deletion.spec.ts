/**
 * @fileoverview OAuthService in the central callback mode: an account scheduled for deletion cannot sign in
 * through the central callback, nor through the handoff that follows it, whether the provider identity is
 * already linked or the account is scheduled in the seconds between the two.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { Request } from 'express'

import { OAUTH_PLUGINS } from './oauth.constants'
import { OAuthService } from './oauth.service'
import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import type { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { SessionService } from '../services/session.service'
import { TokenManagerService } from '../services/token-manager.service'
import { WorkspaceInvitationAcceptService } from '../services/workspace-invitation-accept.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const STATE = 'e'.repeat(64)
const ORIGIN = 'https://app.example.com'
const CLIENT = { ip: '1.2.3.4', userAgent: 'jest', headers: {} }
const ACTIVE = {
  id: 'user-1',
  email: 'person@example.com',
  name: 'Person',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  mfaEnabled: false,
  passwordHash: null,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}
const SCHEDULED = { ...ACTIVE, deletionScheduledAt: new Date('2027-01-10T00:00:00.000Z') }
const PROFILE = {
  provider: 'google',
  providerId: 'g-1',
  email: 'person@example.com',
  emailVerified: true,
  name: 'Person'
}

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

/** The service over the doubles, with the central mode on. */
async function build(): Promise<OAuthService> {
  const options = {
    tenants: { mode: 'off' },
    sessions: { enabled: false },
    secureCookies: true,
    routePrefix: 'auth',
    blockedStatuses: ['BANNED'],
    emailVerification: { required: false },
    registration: 'open',
    oauth: {
      centralCallback: { enabled: true, allowedHosts: ['app.example.com'], handoffTtlSeconds: 45 }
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
      { provide: SessionService, useValue: { createSession: jest.fn() } },
      { provide: BYMAX_AUTH_OPTIONS, useValue: options },
      { provide: WorkspaceInvitationAcceptService, useValue: {} }
    ]
  }).compile()
  return module.get(OAuthService)
}

/** The state record the flow stored when it started on the origin host. */
function stateRecord(): string {
  return JSON.stringify({
    provider: 'google',
    tenantId: 'tenant-1',
    codeVerifier: 'v',
    originHost: ORIGIN
  })
}

/** The code a promise rejects with, or `undefined` when it resolves. */
async function code(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise
  } catch (error) {
    return ((error as AuthException).getResponse() as { error: { code: string } }).error.code
  }
  return undefined
}

describe('OAuthService in the central callback mode: an account scheduled for deletion', () => {
  beforeEach(() => {
    jest.resetAllMocks()
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    plugin.exchangeCode.mockResolvedValue({ access_token: 'at' })
    plugin.fetchProfile.mockResolvedValue(PROFILE)
    users.findByOAuthId.mockResolvedValue(null)
    users.findByEmail.mockResolvedValue(null)
    hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
    tokens.readEpoch.mockResolvedValue(0)
    redis.setIfAbsent.mockResolvedValue(true)
    tokens.issueTokens.mockResolvedValue({ user: ACTIVE, accessToken: 'a', rawRefreshToken: 'r' })
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  // Scenario: the provider identity is linked to an account that is scheduled for deletion.
  // Expected: the central callback refuses it with the pending-deletion code and leaves no handoff.
  it('is refused at the central callback, which leaves no handoff', async () => {
    users.findByOAuthId.mockResolvedValue(SCHEDULED)
    redis.getdel.mockResolvedValue(stateRecord())

    const service = await build()

    await expect(code(service.handleCentralCallback('google', 'c', STATE, CLIENT))).resolves.toBe(
      AUTH_ERROR_CODES.ACCOUNT_PENDING_DELETION
    )
    expect(redis.setIfAbsent).not.toHaveBeenCalled()
  })

  // Scenario: the account is active when the callback leaves the handoff, and scheduled before the
  // browser redeems it on the origin host. Expected: the redemption re-reads the row, answers
  // `auth.oauth_failed` like every other refusal of a handoff, logs `account_refused`, and issues no session.
  it('is refused at the handoff as a failed sign-in when it was scheduled after the callback', async () => {
    users.findByOAuthId.mockResolvedValue(ACTIVE)
    users.findById.mockResolvedValue(ACTIVE)
    redis.getdel.mockResolvedValueOnce(stateRecord())
    const service = await build()
    await service.handleCentralCallback('google', 'c', STATE, CLIENT)
    const [, handoff] = redis.setIfAbsent.mock.calls[0] as [string, string]

    users.findById.mockResolvedValue(SCHEDULED)
    redis.getdel.mockResolvedValueOnce(handoff)
    const request = { headers: {}, protocol: 'https', host: 'app.example.com' } as Request

    await expect(code(service.redeemHandoff('f'.repeat(64), request, STATE, CLIENT))).resolves.toBe(
      AUTH_ERROR_CODES.OAUTH_FAILED
    )
    expect(JSON.stringify(jest.mocked(Logger.prototype.warn).mock.calls)).toContain(
      'account_refused'
    )
    expect(tokens.issueTokens).not.toHaveBeenCalled()
  })
})
