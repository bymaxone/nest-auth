/**
 * @fileoverview The new methods of the platform user repository, read through the guard: a page is a
 * copy, a count is read entry by entry, a typed refusal of `create` reaches
 * the caller as given, and a method the host does not have stays absent.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type {
  AuthPlatformUser,
  IPlatformUserRepository
} from '../interfaces/platform-user-repository.interface'
import { guardPlatformUserRepository, guardRepository } from './host-read'
import {
  PLATFORM_USER_REPOSITORY_CONTRACT,
  type ErasedRepositoryContract
} from './repository-contracts'

const CONTRACT = PLATFORM_USER_REPOSITORY_CONTRACT as ErasedRepositoryContract

const WHEN = new Date(Date.UTC(2030, 0, 1))

const ROW: AuthPlatformUser = {
  id: 'p1',
  email: 'ada@example.test',
  name: 'Ada',
  passwordHash: 'hash',
  role: 'ADMIN',
  status: 'ACTIVE',
  mfaEnabled: false,
  lastLoginAt: null,
  updatedAt: WHEN,
  createdAt: WHEN
}

const guard = (host: Partial<IPlatformUserRepository>): IPlatformUserRepository =>
  guardRepository(host as IPlatformUserRepository, CONTRACT)

describe('the platform user repository read through the guard', () => {
  // Scenario: a page of safe rows. Expected: each row arrives as a copy with every safe field and the cursor, so a caller cannot change what the host holds.
  it('hands a listed page to the caller as a copy', async () => {
    const { passwordHash: _hash, ...safeRow } = ROW
    const repository = guard({
      list: async () => ({ items: [safeRow], nextCursor: 'next' })
    })

    const page = await (repository.list as NonNullable<typeof repository.list>)({ limit: 10 })

    expect(page).toEqual({ items: [safeRow], nextCursor: 'next' })
    expect(page.items[0]).not.toBe(safeRow)
  })

  // Scenario: a count keyed by a role and a status the host chose. Expected: every entry arrives, whatever its key.
  it('reads every entry of a count', async () => {
    const repository = guard({
      count: async () => ({ total: 3, byStatus: { ACTIVE: 2, SUSPENDED: 1 }, byRole: { ADMIN: 3 } })
    })

    const counts = await (repository.count as NonNullable<typeof repository.count>)()

    expect(counts).toEqual({
      total: 3,
      byStatus: { ACTIVE: 2, SUSPENDED: 1 },
      byRole: { ADMIN: 3 }
    })
  })

  // Scenario: `create` refuses a taken address with the library's typed error. Expected: the caller sees that error, not auth.internal.
  it('lets the typed refusal of create through as it was thrown', async () => {
    const refusal = new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
    const repository = guard({
      create: async () => {
        throw refusal
      }
    })

    await expect(
      (repository.create as NonNullable<typeof repository.create>)({
        email: 'ada@example.test',
        name: 'Ada',
        passwordHash: 'hash',
        role: 'ADMIN',
        status: 'ACTIVE'
      })
    ).rejects.toBe(refusal)
  })

  // Scenario: an untyped failure of `create`. Expected: it ends as auth.internal, never as the host's own error.
  it('turns an untyped failure of create into auth.internal', async () => {
    const repository = guard({
      create: async () => {
        throw new Error('db down')
      }
    })

    await expect(
      (repository.create as NonNullable<typeof repository.create>)({
        email: 'ada@example.test',
        name: 'Ada',
        passwordHash: 'hash',
        role: 'ADMIN',
        status: 'ACTIVE'
      })
    ).rejects.toMatchObject({ response: { error: { code: AUTH_ERROR_CODES.INTERNAL } } })
  })

  // Scenario: the answer of create. Expected: the stored row, full, as a copy.
  it('answers the created row as a copy of the full record', async () => {
    const repository = guard({ create: async () => ROW })

    const created = await (repository.create as NonNullable<typeof repository.create>)({
      email: ROW.email,
      name: ROW.name,
      passwordHash: ROW.passwordHash,
      role: ROW.role,
      status: ROW.status
    })

    expect(created).toEqual(ROW)
    expect(created).not.toBe(ROW)
  })

  // Scenario: the two guarded writes answer their result strings. Expected: the string reaches the caller.
  it('passes the result of the two guarded writes', async () => {
    const repository = guard({
      updateRole: async () => 'last_admin',
      updateStatusGuarded: async () => 'status_changed'
    })

    await expect(
      (repository.updateRole as NonNullable<typeof repository.updateRole>)({
        userId: 'p1',
        expectedRole: 'ADMIN',
        expectedStatus: 'ACTIVE',
        role: 'SUPPORT'
      })
    ).resolves.toBe('last_admin')
    await expect(
      (repository.updateStatusGuarded as NonNullable<typeof repository.updateStatusGuarded>)({
        userId: 'p1',
        expectedStatus: 'ACTIVE',
        expectedRole: 'ADMIN',
        status: 'SUSPENDED'
      })
    ).resolves.toBe('status_changed')
  })

  // Scenario: a host that has none of the new methods. Expected: none appears, so no caller can reach an unguarded write.
  it('adds no method the host does not have', () => {
    const repository = guard({})

    expect(repository.create).toBeUndefined()
    expect(repository.list).toBeUndefined()
    expect(repository.count).toBeUndefined()
    expect(repository.updateRole).toBeUndefined()
    expect(repository.updateStatusGuarded).toBeUndefined()
  })
})

describe('guardPlatformUserRepository', () => {
  // Scenario: the exported guard on a host row that carries a hash. Expected: the read answers a copy, so the
  // caller holds no reference to what the host keeps, and the method set is the host's own.
  it('reads the host repository the way the library does', async () => {
    const repository = guardPlatformUserRepository({
      findById: async () => ROW,
      findByEmail: async () => null,
      updateLastLogin: async () => undefined,
      updateMfa: async () => undefined,
      updatePassword: async () => undefined,
      updateStatus: async () => undefined
    })

    const row = await repository.findById('p1')

    expect(row).toEqual(ROW)
    expect(row).not.toBe(ROW)
    expect(repository.list).toBeUndefined()
  })
})
