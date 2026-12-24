/**
 * The two halves of an OAuth sign-in: `resolveSignIn` decides who the flow is, `openSignIn` signs
 * that person in. Nothing that says "this person signed in" may happen on the resolving half.
 */

import { Logger } from '@nestjs/common'

import { openSignIn, resolveSignIn, type SignInDeps } from './oauth-sign-in'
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
const invitation = { judgeNewAccount: jest.fn(), complete: jest.fn() }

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
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {})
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
    })
  })
})
