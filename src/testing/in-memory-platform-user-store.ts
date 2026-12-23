/**
 * @fileoverview An in-memory `IPlatformUserRepository` for tests and for hosts that want a
 * reference to compare their own against. It implements the optional methods too, so the conformance
 * kit runs every case against it.
 *
 * Every write runs synchronously inside one call, so each is atomic the way a database
 * compare-and-set is: two writes started together are applied one after the other.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type {
  AuthPlatformUser,
  CreatePlatformUserData,
  IPlatformUserRepository,
  ListPlatformUsersParams,
  PlatformUserCounts,
  PlatformUserPage,
  SafeAuthPlatformUser,
  UpdatePlatformMfaData,
  UpdatePlatformRoleParams,
  UpdatePlatformRoleResult,
  UpdatePlatformStatusGuardedParams,
  UpdatePlatformStatusGuardedResult
} from '@bymax-one/nest-auth'

import type { PlatformUserSeed } from './platform-user-conformance.types'

/** The in-memory store: the port, a way to store an account as given, and a reset. */
export interface InMemoryPlatformUserStore extends IPlatformUserRepository {
  /** Stores an account as given and answers the full row, with its id. */
  seed: (account: PlatformUserSeed) => Promise<AuthPlatformUser>
  /** Deletes every platform user. */
  reset: () => Promise<void>
}

/** A copy a caller can change without changing the stored row. */
function copy(row: AuthPlatformUser): AuthPlatformUser {
  return {
    ...row,
    lastLoginAt: row.lastLoginAt === null ? null : new Date(row.lastLoginAt),
    updatedAt: new Date(row.updatedAt),
    createdAt: new Date(row.createdAt),
    ...(row.mfaRecoveryCodes === undefined ? {} : { mfaRecoveryCodes: [...row.mfaRecoveryCodes] })
  }
}

/** The safe projection of a row: the credentials are left out by name. */
function safe(row: AuthPlatformUser): SafeAuthPlatformUser {
  const { passwordHash: _hash, mfaSecret: _secret, mfaRecoveryCodes: _codes, ...rest } = copy(row)
  return rest
}

/** Newest first, the larger id first among equal times. */
function newestFirst(a: AuthPlatformUser, b: AuthPlatformUser): number {
  const byTime = b.createdAt.getTime() - a.createdAt.getTime()
  if (byTime !== 0) return byTime
  return a.id < b.id ? 1 : -1
}

/** Encodes the position after a row. */
const encodeCursor = (row: AuthPlatformUser): string =>
  Buffer.from(JSON.stringify([row.createdAt.getTime(), row.id])).toString('base64url')

/** The position a cursor names, or `null` for one this store did not issue. */
function decodeCursor(cursor: string | undefined): readonly [number, string] | null {
  if (cursor === undefined) return null
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'number' &&
      typeof parsed[1] === 'string'
    ) {
      return [parsed[0], parsed[1]]
    }
  } catch {
    // A cursor that does not decode is treated as no cursor.
  }
  return null
}

/** Whether `status` is one of the blocked statuses, ignoring letter case. */
const isBlocked = (status: string, blocked: readonly string[] | undefined): boolean =>
  (blocked ?? []).some((b) => b.toLowerCase() === status.toLowerCase())

/** Whether the text is in the name or the e-mail address, ignoring letter case. */
const matchesText = (row: AuthPlatformUser, query: string | undefined): boolean => {
  if (query === undefined || query === '') return true
  const needle = query.toLowerCase()
  return row.name.toLowerCase().includes(needle) || row.email.toLowerCase().includes(needle)
}

type Rows = Map<string, AuthPlatformUser>

const byEmail = (rows: Rows, email: string): AuthPlatformUser | undefined =>
  [...rows.values()].find((row) => row.email.toLowerCase() === email.toLowerCase())

/** Whether another account holds the protected role outside a blocked status. */
const hasOtherHolder = (
  rows: Rows,
  userId: string,
  role: string,
  blocked: readonly string[] | undefined
): boolean =>
  [...rows.values()].some(
    (row) => row.id !== userId && row.role === role && !isBlocked(row.status, blocked)
  )

/** The lookups and the plain updates. */
function makePlainMethods(
  rows: Rows
): Pick<
  IPlatformUserRepository,
  'findById' | 'findByEmail' | 'updateLastLogin' | 'updatePassword' | 'updateMfa' | 'updateStatus'
> {
  const methods: Pick<
    IPlatformUserRepository,
    'findById' | 'findByEmail' | 'updateLastLogin' | 'updatePassword' | 'updateMfa' | 'updateStatus'
  > = {
    findById: async (id) => {
      const row = rows.get(id)
      return await Promise.resolve(row === undefined ? null : copy(row))
    },
    findByEmail: async (email) => {
      const row = byEmail(rows, email)
      return await Promise.resolve(row === undefined ? null : copy(row))
    },
    updateLastLogin: async (id) => {
      const row = rows.get(id)
      if (row !== undefined) row.lastLoginAt = new Date()
      await Promise.resolve()
    },
    updatePassword: async (id, passwordHash) => {
      const row = rows.get(id)
      if (row !== undefined) row.passwordHash = passwordHash
      await Promise.resolve()
    },
    updateMfa: async (id, data: UpdatePlatformMfaData) => {
      const row = rows.get(id)
      if (row !== undefined) {
        row.mfaEnabled = data.mfaEnabled
        if (data.mfaSecret === null) delete row.mfaSecret
        else row.mfaSecret = data.mfaSecret
        if (data.mfaRecoveryCodes === null) delete row.mfaRecoveryCodes
        else row.mfaRecoveryCodes = [...data.mfaRecoveryCodes]
      }
      await Promise.resolve()
    },
    updateStatus: async (id, status) => {
      const row = rows.get(id)
      if (row !== undefined) row.status = status
      await Promise.resolve()
    }
  }
  return methods
}

/** The `create` method: the address is unique ignoring letter case. */
function makeCreate(rows: Rows): (data: CreatePlatformUserData) => Promise<AuthPlatformUser> {
  return async (data) => {
    if (byEmail(rows, data.email) !== undefined) {
      throw new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
    }
    const now = new Date()
    const row: AuthPlatformUser = {
      id: randomUUID(),
      email: data.email,
      name: data.name,
      passwordHash: data.passwordHash,
      role: data.role,
      status: data.status,
      mfaEnabled: false,
      lastLoginAt: null,
      updatedAt: now,
      createdAt: now,
      ...(data.platformId === undefined ? {} : { platformId: data.platformId })
    }
    rows.set(row.id, row)
    return await Promise.resolve(copy(row))
  }
}

/** The `list` method: newest first, filtered, paged by a cursor. */
function makeList(rows: Rows): (params: ListPlatformUsersParams) => Promise<PlatformUserPage> {
  return async (params) => {
    const statuses = params.statuses
    const matching = [...rows.values()]
      .filter(
        (row) =>
          matchesText(row, params.query) &&
          (statuses === undefined || statuses.includes(row.status))
      )
      .sort(newestFirst)
    const after = decodeCursor(params.cursor)
    const rest =
      after === null
        ? matching
        : matching.filter(
            (row) =>
              row.createdAt.getTime() < after[0] ||
              (row.createdAt.getTime() === after[0] && row.id < after[1])
          )
    const page = rest.slice(0, params.limit)
    const last = page.at(-1)
    const nextCursor = rest.length > page.length && last !== undefined ? encodeCursor(last) : null
    return await Promise.resolve({ items: page.map(safe), nextCursor })
  }
}

/** The `count` method: the total and the tallies by status and by role. */
function makeCount(rows: Rows): () => Promise<PlatformUserCounts> {
  return async () => {
    const byStatus = new Map<string, number>()
    const byRole = new Map<string, number>()
    for (const row of rows.values()) {
      byStatus.set(row.status, (byStatus.get(row.status) ?? 0) + 1)
      byRole.set(row.role, (byRole.get(row.role) ?? 0) + 1)
    }
    return await Promise.resolve({
      total: rows.size,
      byStatus: Object.fromEntries(byStatus),
      byRole: Object.fromEntries(byRole)
    })
  }
}

/** The `updateRole` method: compares the pair, then keeps the last holder of the protected role. */
function makeUpdateRole(
  rows: Rows
): (params: UpdatePlatformRoleParams) => Promise<UpdatePlatformRoleResult> {
  return async (params) => {
    const row = rows.get(params.userId)
    if (row === undefined) return await Promise.resolve('not_found')
    if (row.role !== params.expectedRole || row.status !== params.expectedStatus) {
      return await Promise.resolve('role_changed')
    }
    const leaving =
      params.protectedRole !== undefined &&
      row.role === params.protectedRole &&
      params.role !== params.protectedRole
    if (
      leaving &&
      params.protectedRole !== undefined &&
      !hasOtherHolder(rows, row.id, params.protectedRole, params.blockedStatuses)
    ) {
      return await Promise.resolve('last_admin')
    }
    row.role = params.role
    row.updatedAt = new Date()
    return await Promise.resolve('ok')
  }
}

/** The `updateStatusGuarded` method: compares the pair, then keeps the last holder of the protected role. */
function makeUpdateStatusGuarded(
  rows: Rows
): (params: UpdatePlatformStatusGuardedParams) => Promise<UpdatePlatformStatusGuardedResult> {
  return async (params) => {
    const row = rows.get(params.userId)
    if (row === undefined) return await Promise.resolve('not_found')
    if (row.status !== params.expectedStatus || row.role !== params.expectedRole) {
      return await Promise.resolve('status_changed')
    }
    const leaving =
      params.protectedRole !== undefined &&
      row.role === params.protectedRole &&
      isBlocked(params.status, params.blockedStatuses)
    if (
      leaving &&
      params.protectedRole !== undefined &&
      !hasOtherHolder(rows, row.id, params.protectedRole, params.blockedStatuses)
    ) {
      return await Promise.resolve('last_admin')
    }
    row.status = params.status
    row.updatedAt = new Date()
    return await Promise.resolve('ok')
  }
}

/** The `seed` and `reset` helpers. */
function makeHelpers(rows: Rows): Pick<InMemoryPlatformUserStore, 'seed' | 'reset'> {
  const helpers: Pick<InMemoryPlatformUserStore, 'seed' | 'reset'> = {
    seed: async (account) => {
      const row: AuthPlatformUser = {
        id: randomUUID(),
        email: account.email,
        name: account.name,
        passwordHash: account.passwordHash,
        role: account.role,
        status: account.status,
        mfaEnabled: account.mfaEnabled,
        lastLoginAt: null,
        updatedAt: new Date(account.createdAt),
        createdAt: new Date(account.createdAt),
        ...(account.mfaSecret === undefined ? {} : { mfaSecret: account.mfaSecret }),
        ...(account.mfaRecoveryCodes === undefined
          ? {}
          : { mfaRecoveryCodes: [...account.mfaRecoveryCodes] })
      }
      rows.set(row.id, row)
      return await Promise.resolve(copy(row))
    },
    reset: async () => {
      rows.clear()
      await Promise.resolve()
    }
  }
  return helpers
}

/**
 * Creates an empty in-memory platform user store.
 *
 * @returns A repository that implements every optional method, plus `seed` and `reset`.
 * @example
 * const store = createInMemoryPlatformUserStore()
 * const report = await runPlatformUserPortConformance({ repository: store, seed: store.seed, vocabulary, reset: store.reset })
 */
export function createInMemoryPlatformUserStore(): InMemoryPlatformUserStore {
  const rows: Rows = new Map()
  return {
    ...makePlainMethods(rows),
    create: makeCreate(rows),
    list: makeList(rows),
    count: makeCount(rows),
    updateRole: makeUpdateRole(rows),
    updateStatusGuarded: makeUpdateStatusGuarded(rows),
    ...makeHelpers(rows)
  }
}
