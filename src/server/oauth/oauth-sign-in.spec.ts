/**
 * The two halves of an OAuth sign-in: `resolveSignIn` decides who the flow is, `openSignIn` signs
 * that person in. Nothing that says "this person signed in" may happen on the resolving half.
 */

import { Logger } from '@nestjs/common'

import { openSignIn, reopenSignIn, resolveSignIn, type SignInDeps } from './oauth-sign-in'
import type { HandoffRecord } from './oauth-handoff-record'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { IUserRepository } from '../interfaces/user-repository.interface'

const AUTH_USER = {
  id: 'user-1',
  email: 'user@example.com',
  name: 'Test User',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  mfaEnabled: false,
  passwordHash: 'scrypt:salt:hash',
  mfaSecret: 'encrypted-secret',
  mfaRecoveryCodes: ['code1'],
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}

const PROFILE = {
  provider: 'google',
  providerId: 'g-123',
  email: 'user@example.com',
  emailVerified: true,
  name: 'Test User'
}

const OAUTH_LOGIN = { linkedBySubject: false, emailClaimed: true }

const userRepo: jest.Mocked<IUserRepository> = {
  findById: jest.fn(),
  findByEmail: jest.fn(),
  create: jest.fn(),
  updatePassword: jest.fn(),
  updateMfa: jest.fn(),
  updateLastLogin: jest.fn(),
  updateStatus: jest.fn(),
  updateEmailVerified: jest.fn(),
  updateEmail: jest.fn(),
  findByOAuthId: jest.fn(),
  linkOAuth: jest.fn(),
  createWithOAuth: jest.fn()
}
const hooks = { onOAuthLogin: jest.fn(), afterLogin: jest.fn() }
const tokenManager = {
  readEpoch: jest.fn(),
  issueTokens: jest.fn(),
  issueMfaTempToken: jest.fn()
}
const sessionService = { createSession: jest.fn() }
const invitation = { judgeNewAccount: jest.fn(), complete: jest.fn(), state: jest.fn() }
const accepts = {
  prepareOAuth: jest.fn(),
  judgeNewAccount: jest.fn(),
  completeOAuth: jest.fn(),
  announceCreated: jest.fn()
}
let log: jest.SpyInstance

function loggedEvents(): string[] {
  return log.mock.calls.map(([entry]) => (entry as { event: string }).event)
}

const deps = (): SignInDeps => ({
  hooks,
  userRepo,
  tokenManager,
  sessionService,
  options: {
    sessions: { enabled: true },
    blockedStatuses: ['BANNED'],
    emailVerification: { required: false },
    registration: 'open'
  },
  logger: new Logger('test')
})

const flow = () => ({
  provider: 'google',
  tenantId: 'tenant-1',
  profile: PROFILE,
  existingAuthUser: null,
  oauthLogin: OAUTH_LOGIN,
  via: 'oauth' as const,
  ip: '1.2.3.4',
  userAgent: 'TestBrowser/1.0',
  headers: {}
})

const CLIENT = { ip: '9.9.9.9', userAgent: 'Handoff/2.0' }

describe('oauth sign-in halves', () => {
  beforeEach(() => {
    jest.resetAllMocks()
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {})
    userRepo.findByEmail.mockResolvedValue(null)
    userRepo.createWithOAuth.mockResolvedValue(AUTH_USER)
    userRepo.updateLastLogin.mockResolvedValue(undefined)
    hooks.onOAuthLogin.mockResolvedValue({ action: 'create' })
    tokenManager.readEpoch.mockResolvedValue(7)
    tokenManager.issueTokens.mockResolvedValue({
      user: { id: 'user-1' },
      accessToken: 'a',
      rawRefreshToken: 'r'
    })
    tokenManager.issueMfaTempToken.mockResolvedValue('mfa.jwt')
    invitation.complete.mockResolvedValue(() => undefined)
  })

  describe('resolveSignIn', () => {
    it('runs the hook, makes the account and reads the epoch', async () => {
      const resolved = await resolveSignIn(deps(), flow(), null)

      expect(hooks.onOAuthLogin).toHaveBeenCalledTimes(1)
      expect(userRepo.createWithOAuth).toHaveBeenCalledTimes(1)
      expect(resolved.authUser).toBe(AUTH_USER)
      expect(resolved.epoch).toBe(7)
    })

    it.each([false, true])(
      'opens no session and records no sign-in (mfaEnabled %s)',
      async (mfaEnabled) => {
        userRepo.createWithOAuth.mockResolvedValue({ ...AUTH_USER, mfaEnabled })
        invitation.judgeNewAccount.mockResolvedValue(undefined)

        await resolveSignIn(deps(), flow(), invitation)

        expect(tokenManager.issueTokens).not.toHaveBeenCalled()
        expect(tokenManager.issueMfaTempToken).not.toHaveBeenCalled()
        expect(sessionService.createSession).not.toHaveBeenCalled()
        expect(userRepo.updateLastLogin).not.toHaveBeenCalled()
        expect(hooks.afterLogin).not.toHaveBeenCalled()
        expect(invitation.complete).not.toHaveBeenCalled()
        expect(loggedEvents()).not.toContain('AUTH_LOGIN_SUCCEEDED')
        expect(loggedEvents()).not.toContain('AUTH_LOGIN_MFA_CHALLENGED')
      }
    )

    it('refuses a rejected flow before anything is created', async () => {
      hooks.onOAuthLogin.mockResolvedValue({ action: 'reject' })

      await expect(resolveSignIn(deps(), flow(), null)).rejects.toBeInstanceOf(AuthException)
      expect(userRepo.createWithOAuth).not.toHaveBeenCalled()
    })
  })

  describe('openSignIn', () => {
    it('issues the session for the client it is given, with the epoch resolve read', async () => {
      const resolved = await resolveSignIn(deps(), flow(), invitation)
      tokenManager.readEpoch.mockClear()

      await openSignIn(deps(), resolved, CLIENT)

      expect(tokenManager.readEpoch).not.toHaveBeenCalled()
      expect(tokenManager.issueTokens).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'user-1' }),
        '9.9.9.9',
        'Handoff/2.0',
        7,
        expect.anything()
      )
      expect(sessionService.createSession).toHaveBeenCalledWith(
        expect.objectContaining({ ip: '9.9.9.9', userAgent: 'Handoff/2.0' })
      )
      expect(invitation.complete).toHaveBeenCalledTimes(1)
      expect(userRepo.updateLastLogin).toHaveBeenCalledTimes(1)
    })

    it('raises the 503 of a refused session and does not record the login', async () => {
      const resolved = await resolveSignIn(deps(), flow(), invitation)
      const refusal = new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
      sessionService.createSession.mockRejectedValue(refusal)

      await expect(openSignIn(deps(), resolved, CLIENT)).rejects.toBe(refusal)

      expect(userRepo.updateLastLogin).not.toHaveBeenCalled()
    })

    it('issues the challenge, and nothing else, for an account with a second factor', async () => {
      userRepo.createWithOAuth.mockResolvedValue({ ...AUTH_USER, mfaEnabled: true })
      const resolved = await resolveSignIn(deps(), flow(), invitation)

      const out = await openSignIn(deps(), resolved, CLIENT)

      expect(out).toEqual({ mfaRequired: true, mfaTempToken: 'mfa.jwt' })
      expect(tokenManager.issueMfaTempToken).toHaveBeenCalledWith(
        'user-1',
        'dashboard',
        7,
        'tenant-1'
      )
      expect(tokenManager.issueTokens).not.toHaveBeenCalled()
      expect(invitation.complete).not.toHaveBeenCalled()
      expect(sessionService.createSession).not.toHaveBeenCalled()
      expect(userRepo.updateLastLogin).not.toHaveBeenCalled()
      expect(hooks.afterLogin).not.toHaveBeenCalled()
    })
  })

  describe('reopenSignIn', () => {
    const HASH = 'b'.repeat(64)
    const record = (overrides: Partial<HandoffRecord> = {}): HandoffRecord => ({
      v: 1,
      userId: 'user-1',
      tenantId: 'tenant-1',
      provider: 'google',
      originHost: 'https://acme.example.com',
      stateHash: 'a'.repeat(64),
      epoch: 4,
      created: false,
      oauthLogin: { linkedBySubject: true, emailClaimed: true },
      ...overrides
    })
    const request = { ip: '9.9.9.9', userAgent: 'Handoff/2.0', headers: { 'x-a': 'b' } }

    beforeEach(() => {
      userRepo.findById.mockResolvedValue(AUTH_USER)
      accepts.completeOAuth.mockResolvedValue(undefined)
      tokenManager.readEpoch.mockResolvedValue(4)
    })

    it('refuses a record whose token epoch is no longer the current one', async () => {
      tokenManager.readEpoch.mockResolvedValue(5)

      await expect(reopenSignIn(deps(), record(), request, accepts)).rejects.toMatchObject({
        response: { error: { code: 'auth.oauth_failed' } }
      })
    })

    it('reads the account again by id and tenant, and answers the record epoch', async () => {
      const resolved = await reopenSignIn(deps(), record(), request, accepts)

      expect(userRepo.findById).toHaveBeenCalledWith({ id: 'user-1', tenantId: 'tenant-1' })
      expect(tokenManager.readEpoch).toHaveBeenCalledWith('user-1', 'tenant-1', 'dashboard')
      expect(resolved.authUser).toBe(AUTH_USER)
      expect(resolved.epoch).toBe(4)
      expect(resolved.created).toBe(false)
      expect(resolved.via).toBe('oauth')
    })

    it('reads the account again for an account the callback created', async () => {
      await reopenSignIn(deps(), record({ created: true }), request, accepts)

      expect(userRepo.findById).toHaveBeenCalledTimes(1)
    })

    it('builds the context from this request, the record and the reloaded address', async () => {
      userRepo.findById.mockResolvedValue({ ...AUTH_USER, email: 'account@example.com' })

      const { hookContext } = await reopenSignIn(
        deps(),
        record({ oauthLogin: { linkedBySubject: true, emailClaimed: false } }),
        request,
        accepts
      )

      expect(hookContext).toEqual(
        expect.objectContaining({
          plane: 'dashboard',
          tenantId: 'tenant-1',
          email: 'account@example.com',
          ip: '9.9.9.9',
          userAgent: 'Handoff/2.0',
          oauthLogin: { linkedBySubject: true, emailClaimed: false }
        })
      )
    })

    it.each([
      ['an account that is gone', null, 'auth.oauth_failed'],
      ['an account of another tenant', { ...AUTH_USER, tenantId: 'tenant-2' }, 'auth.oauth_failed'],
      ['a blocked account', { ...AUTH_USER, status: 'BANNED' }, 'auth.account_banned']
    ])('refuses %s', async (_name, account, code) => {
      userRepo.findById.mockResolvedValue(account)

      await expect(reopenSignIn(deps(), record(), request, accepts)).rejects.toMatchObject({
        response: { error: { code } }
      })
    })

    it('refuses an address that is not verified where verification is required', async () => {
      userRepo.findById.mockResolvedValue({ ...AUTH_USER, emailVerified: false })
      const strict: SignInDeps = {
        ...deps(),
        options: { ...deps().options, emailVerification: { required: true } }
      }

      await expect(reopenSignIn(strict, record(), request, accepts)).rejects.toMatchObject({
        response: { error: { code: 'auth.email_not_verified' } }
      })
    })

    it('has no invitation for a record without one, and the hash and answer for one with', async () => {
      expect((await reopenSignIn(deps(), record(), request, accepts)).invitation).toBeNull()

      const resolved = await reopenSignIn(
        deps(),
        record({ invitation: { hash: HASH, hostAsked: true } }),
        request,
        accepts
      )
      const announce = await resolved.invitation?.complete(AUTH_USER, false, resolved.hookContext)

      expect(accepts.completeOAuth).toHaveBeenCalledWith(
        { tokenHash: HASH },
        AUTH_USER,
        resolved.hookContext,
        true
      )
      expect(announce).toBeInstanceOf(Function)
    })

    it('refuses an invitation when workspaces are not enabled', async () => {
      await expect(
        reopenSignIn(
          deps(),
          record({ invitation: { hash: HASH, hostAsked: false } }),
          request,
          null
        )
      ).rejects.toMatchObject({ response: { error: { code: 'auth.invalid_invitation_token' } } })
    })

    it('opens the session of the handoff request through openSignIn', async () => {
      const resolved = await reopenSignIn(deps(), record(), request, accepts)

      await openSignIn(deps(), resolved, request)

      expect(tokenManager.issueTokens).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'user-1' }),
        '9.9.9.9',
        'Handoff/2.0',
        4,
        expect.anything()
      )
      expect(loggedEvents()).toContain('AUTH_LOGIN_SUCCEEDED')
    })
  })
})
