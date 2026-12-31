/**
 * Unit tests for {@link ProfileService}.
 *
 * A rename is a read, a write and a second read. A name the account already has stops after the
 * first read: nothing is written and no hook is told.
 *
 * @layer Service
 */

import { Logger } from '@nestjs/common'

import { ProfileService } from './profile.service'
import { expectEvent } from '../__tests__/log-events'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { HookContext, IAuthHooks } from '../interfaces/auth-hooks.interface'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const USER = {
  id: 'user-1',
  email: 'owner@example.com',
  name: 'Old Name',
  passwordHash: 'scrypt:salt:hash',
  mfaSecret: 'encrypted-secret',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  mfaEnabled: true,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}

const CONTEXT: HookContext = {
  plane: 'dashboard',
  userId: 'user-1',
  tenantId: 'tenant-1',
  ip: '203.0.113.7',
  userAgent: 'agent/1.0',
  sanitizedHeaders: {}
}

let userRepo: { findById: jest.Mock; updateProfile: jest.Mock | undefined }
let hooks: IAuthHooks | null

function build(): ProfileService {
  return new ProfileService(userRepo as never, hooksRefOf(hooks))
}

async function errorOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (err) {
    return (err as AuthException).getResponse()
  }
  return undefined
}

function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

describe('ProfileService', () => {
  beforeEach(() => {
    jest.restoreAllMocks()
    userRepo = {
      findById: jest
        .fn()
        .mockResolvedValueOnce({ ...USER })
        .mockResolvedValueOnce({ ...USER, name: 'New Name' }),
      updateProfile: jest.fn().mockResolvedValue(undefined)
    }
    hooks = { afterProfileUpdated: jest.fn() }
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })

  describe('onModuleInit', () => {
    it('boots when the repository can write a name', () => {
      expect(() => build().onModuleInit()).not.toThrow()
    })

    it.each([
      ['absent', undefined],
      ['null', null],
      ['not a function', 'yes']
    ])('refuses to boot when updateProfile is %s', (_label, value) => {
      Object.assign(userRepo, { updateProfile: value })

      expect(() => build().onModuleInit()).toThrow(
        'BymaxAuthModule: controllers.profile is enabled but the configured user repository ' +
          'implements no updateProfile.'
      )
    })
  })

  describe('updateProfile', () => {
    it('writes the name, re-reads the account and answers it without secrets', async () => {
      const result = await build().updateProfile(
        'user-1',
        'tenant-1',
        { name: 'New Name' },
        CONTEXT
      )

      expect(userRepo.updateProfile).toHaveBeenCalledWith({
        id: 'user-1',
        tenantId: 'tenant-1',
        name: 'New Name'
      })
      expect(result.name).toBe('New Name')
      expect(result).not.toHaveProperty('passwordHash')
      expect(result).not.toHaveProperty('mfaSecret')
    })

    it('tells afterProfileUpdated the stored account, the previous name and the context', async () => {
      await build().updateProfile('user-1', 'tenant-1', { name: 'New Name' }, CONTEXT)
      await flush()

      expect(hooks?.afterProfileUpdated).toHaveBeenCalledTimes(1)
      const [user, previous, context] = (hooks?.afterProfileUpdated as jest.Mock).mock.calls[0]
      expect(user).toMatchObject({ id: 'user-1', name: 'New Name' })
      expect(previous).toEqual({ name: 'Old Name' })
      expect(context).toBe(CONTEXT)
    })

    it('writes nothing and calls no hook when the name is the one stored', async () => {
      const result = await build().updateProfile(
        'user-1',
        'tenant-1',
        { name: 'Old Name' },
        CONTEXT
      )
      await flush()

      expect(result.name).toBe('Old Name')
      expect(userRepo.updateProfile).not.toHaveBeenCalled()
      expect(userRepo.findById).toHaveBeenCalledTimes(1)
      expect(hooks?.afterProfileUpdated).not.toHaveBeenCalled()
    })

    it('answers when the host registered no hooks', async () => {
      hooks = null

      const result = await build().updateProfile(
        'user-1',
        'tenant-1',
        { name: 'New Name' },
        CONTEXT
      )

      expect(result.name).toBe('New Name')
    })

    it('answers when the hooks define no afterProfileUpdated', async () => {
      hooks = {}

      const result = await build().updateProfile(
        'user-1',
        'tenant-1',
        { name: 'New Name' },
        CONTEXT
      )

      expect(result.name).toBe('New Name')
    })

    it('refuses with token_invalid when the account is gone before the write', async () => {
      userRepo.findById = jest.fn().mockResolvedValue(null)

      const body = await errorOf(
        build().updateProfile('user-1', 'tenant-1', { name: 'X Y' }, CONTEXT)
      )

      expect(body).toMatchObject({ error: { code: AUTH_ERROR_CODES.TOKEN_INVALID } })
      expect(userRepo.updateProfile).not.toHaveBeenCalled()
    })

    it('refuses with token_invalid when the re-read finds no account, and fires no hook', async () => {
      userRepo.findById = jest
        .fn()
        .mockResolvedValueOnce({ ...USER })
        .mockResolvedValueOnce(null)

      const body = await errorOf(
        build().updateProfile('user-1', 'tenant-1', { name: 'X Y' }, CONTEXT)
      )
      await flush()

      expect(body).toMatchObject({ error: { code: AUTH_ERROR_CODES.TOKEN_INVALID } })
      expect(hooks?.afterProfileUpdated).not.toHaveBeenCalled()
    })

    it('logs a failing hook and still answers the caller', async () => {
      const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
      hooks = {
        afterProfileUpdated: jest.fn(() => {
          throw new Error('hook down')
        })
      }

      const result = await build().updateProfile(
        'user-1',
        'tenant-1',
        { name: 'New Name' },
        CONTEXT
      )
      await flush()

      expect(result.name).toBe('New Name')
      expectEvent(errorSpy, 'AUTH_HOOK_FAILED', { hook: 'afterProfileUpdated', how: 'threw' })
    })
  })
})
