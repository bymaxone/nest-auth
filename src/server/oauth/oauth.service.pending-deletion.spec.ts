/**
 * @fileoverview OAuthService: an account scheduled for deletion cannot sign in through the redirect
 * callback or through an ID token, whether the provider identity is already linked or the address
 * finds the account and a link would be written.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { Request } from 'express'

import { OAUTH_ID_TOKEN_VERIFIERS, OAUTH_PLUGINS } from './oauth.constants'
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

const STATE = 'd'.repeat(64)
const SCHEDULED = {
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
  createdAt: new Date('2026-01-01'),
  deletionScheduledAt: new Date('2027-01-10T00:00:00.000Z')
}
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
const redis = { set: jest.fn(), getdel: jest.fn() }
const tokens = {
  readEpoch: jest.fn().mockResolvedValue(0),
  issueTokens: jest.fn(),
  issueMfaTempToken: jest.fn()
}

/** The service over the doubles. */
async function build(): Promise<OAuthService> {
  const options = {
    tenants: { mode: 'off' },
    oauth: { idTokenNonce: 'client' },
    sessions: { enabled: false },
    secureCookies: true,
    blockedStatuses: ['BANNED'],
    emailVerification: { required: false },
    registration: 'open'
  }
  const module = await Test.createTestingModule({
    providers: [
      OAuthService,
      { provide: OAUTH_PLUGINS, useValue: [plugin] },
      { provide: OAUTH_ID_TOKEN_VERIFIERS, useValue: [verifier] },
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

/** The two routes a provider identity enters through. */
const ENTRIES: ReadonlyArray<readonly [string, (service: OAuthService) => Promise<unknown>]> = [
  [
    'the redirect callback',
    (service) => {
      plugin.fetchProfile.mockResolvedValue(PROFILE)
      redis.getdel.mockResolvedValue(
        JSON.stringify({ provider: 'google', tenantId: 'tenant-1', codeVerifier: 'v' })
      )
      return service.handleCallback('google', 'code', STATE, STATE, '1.2.3.4', 'jest', {})
    }
  ],
  [
    'an ID token',
    (service) => {
      verifier.verifyIdToken.mockResolvedValue(PROFILE)
      const req = { ip: '1.2.3.4', headers: {} } as Partial<Request> as Request
      return service.signInWithIdToken(
        'google',
        { idToken: 'a.b.c', tenantId: 'tenant-1', nonce: 'n' },
        req,
        '1.2.3.4',
        'jest'
      )
    }
  ]
]

/** The code a promise rejects with, or `undefined` when it resolves. */
async function code(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise
  } catch (error) {
    return ((error as AuthException).getResponse() as { error: { code: string } }).error.code
  }
  return undefined
}

describe('OAuthService: an account scheduled for deletion', () => {
  beforeEach(() => {
    jest.resetAllMocks()
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    plugin.exchangeCode.mockResolvedValue({ access_token: 'at' })
    users.findByOAuthId.mockResolvedValue(null)
    users.findByEmail.mockResolvedValue(null)
    users.findById.mockResolvedValue(SCHEDULED)
    hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })
    tokens.issueTokens.mockResolvedValue({
      user: SCHEDULED,
      accessToken: 'a',
      rawRefreshToken: 'r'
    })
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  describe.each(ENTRIES)('through %s', (_name, enter) => {
    // Scenario: the provider identity is already linked to an account that is scheduled for deletion.
    // Expected: refused with the pending-deletion code and no session issued.
    it('refuses a linked identity', async () => {
      users.findByOAuthId.mockResolvedValue(SCHEDULED)
      await expect(code(enter(await build()))).resolves.toBe(
        AUTH_ERROR_CODES.ACCOUNT_PENDING_DELETION
      )
      expect(tokens.issueTokens).not.toHaveBeenCalled()
    })
  })

  // Scenario: the address finds a scheduled account and the hook answers link. Only the native
  // sign-in resolves an account by address; the redirect callback resolves by provider identity
  // alone. Expected: refused before the link is written, so the provider identity does not gain a
  // hold on the account.
  it('refuses to link an ID-token identity to it', async () => {
    users.findByEmail.mockResolvedValue(SCHEDULED)
    await expect(code(ENTRIES[1]![1](await build()))).resolves.toBe(
      AUTH_ERROR_CODES.ACCOUNT_PENDING_DELETION
    )
    expect(users.linkOAuth).not.toHaveBeenCalled()
    expect(tokens.issueTokens).not.toHaveBeenCalled()
  })
})
