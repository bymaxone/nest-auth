/**
 * @fileoverview Tests for `WorkspaceCallerService`: loading the account behind a token and
 * re-proving it.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import type { AuthException } from '../errors/auth-exception'
import type { AuthUser, IUserRepository } from '../interfaces/user-repository.interface'
import type { ReauthenticationService } from './reauthentication.service'
import { realReauthentication } from './__tests__/real-reauthentication'
import { WorkspaceCallerService } from './workspace-caller.service'

const SID = '11111111-2222-4333-8444-555555555555'
const CALLER = { sub: 'u1', tenantId: 't1', sid: SID }
const USER: AuthUser = {
  id: 'u1',
  email: 'a@b.c',
  name: 'Alice',
  passwordHash: 'hash',
  role: 'MEMBER',
  status: 'ACTIVE',
  tenantId: 't1',
  emailVerified: true,
  mfaEnabled: true,
  mfaSecret: 'secret',
  mfaRecoveryCodes: ['x'],
  lastLoginAt: null,
  createdAt: new Date(0)
}

function build(found: AuthUser | null = USER): {
  service: WorkspaceCallerService
  findById: jest.Mock
  assertReauthenticated: jest.Mock
} {
  const findById = jest.fn().mockResolvedValue(found)
  const assertReauthenticated = jest.fn().mockResolvedValue(undefined)
  return {
    service: new WorkspaceCallerService(
      { findById } as Partial<IUserRepository> as IUserRepository,
      { assertReauthenticated } as Partial<ReauthenticationService> as ReauthenticationService
    ),
    findById,
    assertReauthenticated
  }
}

async function codeOf(run: Promise<unknown>): Promise<string | undefined> {
  try {
    await run
  } catch (error) {
    return ((error as AuthException).getResponse() as { error: { code: string } }).error.code
  }
  return undefined
}

describe('WorkspaceCallerService', () => {
  describe('load', () => {
    it('reads the account by the token subject and tenant and strips its credentials', async () => {
      const { service, findById } = build()

      const user = await service.load(CALLER)

      expect(findById).toHaveBeenCalledWith({ id: 'u1', tenantId: 't1' })
      expect(user).toMatchObject({ id: 'u1', tenantId: 't1', email: 'a@b.c' })
      expect(user).not.toHaveProperty('passwordHash')
      expect(user).not.toHaveProperty('mfaSecret')
      expect(user).not.toHaveProperty('mfaRecoveryCodes')
    })

    it('answers an invalid token when the account no longer exists', async () => {
      const { service } = build(null)

      await expect(codeOf(service.load(CALLER))).resolves.toBe(AUTH_ERROR_CODES.TOKEN_INVALID)
    })
  })

  describe('reauthenticate', () => {
    it('re-proves the dashboard account with its hash and the submitted password', async () => {
      const { service, assertReauthenticated } = build()

      await service.reauthenticate(CALLER, 'pw')

      expect(assertReauthenticated).toHaveBeenCalledWith('dashboard', 'u1', 'hash', 'pw', 't1', SID)
    })

    it('passes an absent password through, for the re-proof to refuse', async () => {
      const { service, assertReauthenticated } = build()

      await service.reauthenticate(CALLER, undefined)

      expect(assertReauthenticated).toHaveBeenCalledWith(
        'dashboard',
        'u1',
        'hash',
        undefined,
        't1',
        SID
      )
    })

    it('hands a passwordless account to the re-proof with a null hash', async () => {
      const { service, assertReauthenticated } = build({ ...USER, passwordHash: null })

      await service.reauthenticate(CALLER, undefined)

      expect(assertReauthenticated).toHaveBeenCalledWith(
        'dashboard',
        'u1',
        null,
        undefined,
        't1',
        SID
      )
    })

    it('answers an invalid token, and proves nothing, when the account no longer exists', async () => {
      const { service, assertReauthenticated } = build(null)

      await expect(codeOf(service.reauthenticate(CALLER, 'pw'))).resolves.toBe(
        AUTH_ERROR_CODES.TOKEN_INVALID
      )
      expect(assertReauthenticated).not.toHaveBeenCalled()
    })
  })

  // Scenario: the account stores an empty string for "no password". Expected: the real re-proof
  // takes the recent sign-in for its proof, and asks for one when there is none. Why: every other
  // flow reads the empty string as "none", so a sign-in must not be answered with invalid_credentials.
  describe('an account that stores an empty hash, through the real re-proof', () => {
    const build = (recent: boolean): { service: WorkspaceCallerService; compare: jest.Mock } => {
      const real = realReauthentication(recent)
      return {
        service: new WorkspaceCallerService(
          {
            findById: jest.fn().mockResolvedValue({ ...USER, passwordHash: '' })
          } as Partial<IUserRepository> as IUserRepository,
          real.service
        ),
        compare: real.compare
      }
    }

    it('passes on a recent sign-in without comparing a password', async () => {
      const { service, compare } = build(true)

      await expect(service.reauthenticate(CALLER, undefined)).resolves.toBeUndefined()
      expect(compare).not.toHaveBeenCalled()
    })

    it('asks for a recent sign-in when there is none', async () => {
      const { service } = build(false)

      await expect(codeOf(service.reauthenticate(CALLER, undefined))).resolves.toBe(
        AUTH_ERROR_CODES.REAUTHENTICATION_REQUIRED
      )
    })
  })
})
