/**
 * @fileoverview OAuthService — the address a provider returns is trimmed and lowercased where it
 * enters the service, through the redirect callback and through an ID token alike, so a
 * repository that compares addresses exactly finds the account a sign-up stored in lowercase and
 * stores a new one the way every other path stores it.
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
import { sha256 } from '../crypto/secure-token'
import { NoOpAuthHooks } from '../hooks/no-op-auth.hooks'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import type { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { SessionService } from '../services/session.service'
import { TokenManagerService } from '../services/token-manager.service'
import { WorkspaceInvitationAcceptService } from '../services/workspace-invitation-accept.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const STATE = 'c'.repeat(64)
const MIXED = '  Person@Example.COM '
const LOWER = 'person@example.com'

const USER = {
  id: 'user-1',
  email: LOWER,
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

/** What a provider returns for the address, verified or not. */
function profile(emailVerified = true): Record<string, unknown> {
  return { provider: 'google', providerId: 'g-1', email: MIXED, emailVerified, name: 'Person' }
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
const accepts = {
  prepareOAuth: jest.fn(),
  judgeNewAccount: jest.fn(),
  completeOAuth: jest.fn(),
  announceCreated: jest.fn()
}

/** The service over the doubles. */
async function build(hooksDouble: object = hooks): Promise<OAuthService> {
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
      hooksRefProvider(hooksDouble),
      { provide: AuthRedisService, useValue: redis },
      { provide: TokenManagerService, useValue: tokens },
      { provide: SessionService, useValue: { createSession: jest.fn() } },
      { provide: BYMAX_AUTH_OPTIONS, useValue: options },
      { provide: WorkspaceInvitationAcceptService, useValue: accepts }
    ]
  }).compile()
  return module.get(OAuthService)
}

/** The two ways a profile enters the service. */
const ENTRIES: ReadonlyArray<
  readonly [string, (service: OAuthService, found: Record<string, unknown>) => Promise<unknown>]
> = [
  [
    'the redirect callback',
    (service, found) => {
      plugin.fetchProfile.mockResolvedValue(found)
      redis.getdel.mockResolvedValue(
        JSON.stringify({ provider: 'google', tenantId: 'tenant-1', codeVerifier: 'v' })
      )
      return service.handleCallback('google', 'code', STATE, STATE, '1.2.3.4', 'jest', {})
    }
  ],
  [
    'an ID token',
    (service, found) => {
      verifier.verifyIdToken.mockResolvedValue(found)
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

describe('OAuthService — the address of the provider', () => {
  beforeEach(() => {
    jest.resetAllMocks()
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    plugin.exchangeCode.mockResolvedValue({ access_token: 'at' })
    users.findByOAuthId.mockResolvedValue(null)
    users.findByEmail.mockResolvedValue(null)
    users.createWithOAuth.mockResolvedValue(USER)
    users.findById.mockResolvedValue(USER)
    users.updateLastLogin.mockResolvedValue(undefined)
    tokens.issueTokens.mockResolvedValue({ user: USER, accessToken: 'a', rawRefreshToken: 'r' })
    hooks.onOAuthLogin.mockResolvedValue({ action: 'create' })
    accepts.prepareOAuth.mockResolvedValue({ key: 'winv:x', record: { kind: 'member' } })
    accepts.completeOAuth.mockResolvedValue({ workspaceId: 'w1', role: 'viewer' })
    accepts.judgeNewAccount.mockResolvedValue(false)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  describe.each(ENTRIES)('through %s', (_name, enter) => {
    // Scenario: no account owns the address and the hook creates. Expected: the account is stored with the
    // lowercase address, so a password reset finds it.
    it('creates the account with the lowercase address', async () => {
      await enter(await build(), profile())

      expect(users.createWithOAuth).toHaveBeenCalledWith(expect.objectContaining({ email: LOWER }))
    })

    // Scenario: an unverified mixed-case address that an account owns in lowercase, the hook creating. Expected:
    // the collision is seen and nothing is created.
    it('refuses to create over an account that owns the address in lowercase', async () => {
      users.findByEmail.mockImplementation(({ email }: { email: string }) =>
        Promise.resolve(email === LOWER ? USER : null)
      )

      await expect(code(enter(await build(), profile(false)))).resolves.toBe(
        AUTH_ERROR_CODES.OAUTH_EMAIL_MISMATCH
      )

      expect(users.createWithOAuth).not.toHaveBeenCalled()
    })
  })

  // Scenario: the provider returns a mixed-case address and the hook links. Expected: the lookup asks for the
  // lowercase address, finds the account, and the hook is told the lowercase address. Only an ID token looks the
  // account up by address before the hook: the redirect callback finds an account to link by its subject alone.
  it('finds the account stored in lowercase and links it', async () => {
    users.findByEmail.mockImplementation(({ email }: { email: string }) =>
      Promise.resolve(email === LOWER ? USER : null)
    )
    hooks.onOAuthLogin.mockResolvedValue({ action: 'link' })

    await ENTRIES[1]![1](await build(), profile())

    expect(users.findByEmail).toHaveBeenCalledWith({ email: LOWER, tenantId: 'tenant-1' })
    expect(hooks.onOAuthLogin).toHaveBeenCalledWith(
      expect.objectContaining({ email: LOWER }),
      expect.objectContaining({ id: 'user-1' }),
      expect.anything()
    )
    expect(users.linkOAuth).toHaveBeenCalledTimes(1)
    expect(users.createWithOAuth).not.toHaveBeenCalled()
  })

  describe.each(ENTRIES)('through %s, with the default hooks', (_name, enter) => {
    const STORED = { ...USER, email: 'Person@Example.com' }

    // Scenario: an account an earlier sign-in stored with a capital letter, found by its subject, and the
    // provider still answers the same address. Expected: the sign-in still succeeds, not "Email mismatch".
    it('keeps signing in an account stored with a capital letter', async () => {
      users.findByOAuthId.mockResolvedValue(STORED)

      await expect(
        code(enter(await build(new NoOpAuthHooks()), profile()))
      ).resolves.toBeUndefined()

      expect(tokens.issueTokens).toHaveBeenCalledTimes(1)
    })
  })

  // Scenario: an ID token whose email claim is only whitespace, for an account linked by its subject.
  // Expected: the claim counts as present, so the address is compared and the sign-in is refused.
  it('refuses an ID token whose email claim is only whitespace', async () => {
    users.findByOAuthId.mockResolvedValue(USER)
    const found = { ...profile(), email: '   ' }

    await expect(code(ENTRIES[1]![1](await build(new NoOpAuthHooks()), found))).resolves.toBe(
      AUTH_ERROR_CODES.OAUTH_FAILED
    )

    expect(tokens.issueTokens).not.toHaveBeenCalled()
  })

  // Scenario: an ID token with no email claim at all, for an account linked by its subject. Expected: the link
  // is kept, as an Apple token after the first sign-in.
  it('keeps a subject link when the ID token has no email claim', async () => {
    users.findByOAuthId.mockResolvedValue(USER)
    const found = { ...profile(), email: '' }

    await expect(
      code(ENTRIES[1]![1](await build(new NoOpAuthHooks()), found))
    ).resolves.toBeUndefined()
  })

  // Scenario: an invitation accepted with a mixed-case address. Expected: the invitation is vetted and
  // completed against the lowercase address.
  it('accepts an invitation against the lowercase address', async () => {
    const invitation = sha256('ab'.repeat(32))
    const service = await build()
    plugin.fetchProfile.mockResolvedValue(profile())
    redis.getdel.mockResolvedValue(
      JSON.stringify({
        provider: 'google',
        tenantId: 'tenant-1',
        codeVerifier: 'v',
        workspaceInvitation: invitation
      })
    )

    await service.handleCallback('google', 'code', STATE, STATE, '1.2.3.4', 'jest', {})

    expect(accepts.prepareOAuth).toHaveBeenCalledWith(invitation, 'tenant-1', {
      email: LOWER,
      emailVerified: true
    })
    expect(accepts.completeOAuth).toHaveBeenCalledWith(
      expect.anything(),
      USER,
      expect.objectContaining({ email: LOWER }),
      false
    )
  })

  // Scenario: an address with nothing in it, as an Apple token after the first sign-in. Expected: it stays empty
  // and cannot provision an account: the flow refuses.
  it('leaves an absent address empty', async () => {
    const found = { ...profile(), email: '' }

    await expect(code(ENTRIES[0]![1](await build(), found))).resolves.toBe(
      AUTH_ERROR_CODES.OAUTH_FAILED
    )

    expect(users.createWithOAuth).not.toHaveBeenCalled()
  })
})
