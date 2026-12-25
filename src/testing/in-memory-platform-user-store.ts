/**
 * @fileoverview An in-memory `IPlatformUserRepository` for tests and for hosts that want a
 * reference to compare their own against. It implements the optional methods too, so the conformance
 * kit runs every case against it.
 *
 * The store imports nothing at run time but `node:crypto`, so the testing entry has no dependency on the
 * main entry. The error for a taken address is built by the host, from its own `AuthException`, so a host
 * that checks `instanceof` on it recognises it.
 *
 * Every write runs synchronously inside one call, so each is atomic the way a database
 * compare-and-set is: two writes started together are applied one after the other.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'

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
} from '../server/interfaces/platform-user-repository.interface'
import type { PlatformUserSeed } from './platform-user-conformance.types'

/** What the store needs from the host. */
export interface InMemoryPlatformUserStoreOptions {
  /**
   * Builds the error `create` throws when the address is taken: the host's own
   * `new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)`. Called once per refused create.
   */
  emailTaken: () => Error
}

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

/** Where a row sits in the listing: its creation time and its id. */
type Position = readonly [time: number, id: string]

/** The position of a row. */
const positionOf = (row: AuthPlatformUser): Position => [row.createdAt.getTime(), row.id]

/** How a store gives out ids and orders two of them: the default is a UUID, larger bytes first. */
export interface PlatformStoreBehavior {
  /** The id of the next account. */
  newId: () => string
  /** Orders two ids; the listing puts the larger one first among accounts created at the same instant. */
  compareIds: (a: string, b: string) => number
}

/** UUIDs, ordered by their UTF-8 bytes. */
const DEFAULT_BEHAVIOR: PlatformStoreBehavior = {
  newId: randomUUID,
  compareIds: (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))
}

/** Newest first, the larger id first among equal times; the one order the sort and the cursor share. */
const byPosition =
  (compareIds: PlatformStoreBehavior['compareIds']) =>
  (a: Position, b: Position): number => {
    const byTime = b[0] - a[0]
    if (byTime !== 0) return byTime
    return compareIds(b[1], a[1])
  }

/** Encodes the position after a row. */
const encodeCursor = (row: AuthPlatformUser): string =>
  Buffer.from(JSON.stringify(positionOf(row))).toString('base64url')

/** The position a cursor names, or `null` for a cursor that does not decode. */
function decodeCursor(cursor: string | undefined): Position | null {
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
  blocked?.some((b) => b.toLowerCase() === status.toLowerCase()) ?? false

/** Whether the text is in the name or the e-mail address, ignoring letter case. */
const matchesText = (row: AuthPlatformUser, query: string | undefined): boolean => {
  if (query === undefined) return true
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

/** The lookups. */
function makeLookups(rows: Rows): Pick<IPlatformUserRepository, 'findById' | 'findByEmail'> {
  const methods: Pick<IPlatformUserRepository, 'findById' | 'findByEmail'> = {
    findById: async (id) => {
      const row = rows.get(id)
      return row === undefined ? null : copy(row)
    },
    findByEmail: async (email) => {
      const row = byEmail(rows, email)
      return row === undefined ? null : copy(row)
    }
  }
  return methods
}

/** The plain updates, each of which stamps `updatedAt`. */
function makePlainUpdates(
  rows: Rows
): Pick<
  IPlatformUserRepository,
  'updateLastLogin' | 'updatePassword' | 'updateMfa' | 'updateStatus'
> {
  const methods: Pick<
    IPlatformUserRepository,
    'updateLastLogin' | 'updatePassword' | 'updateMfa' | 'updateStatus'
  > = {
    updateLastLogin: async (id) => {
      const row = rows.get(id)
      if (row !== undefined) {
        row.lastLoginAt = new Date()
        row.updatedAt = new Date()
      }
    },
    updatePassword: async (id, passwordHash) => {
      const row = rows.get(id)
      if (row !== undefined) {
        row.passwordHash = passwordHash
        row.updatedAt = new Date()
      }
    },
    updateMfa: async (id, data: UpdatePlatformMfaData) => {
      const row = rows.get(id)
      if (row !== undefined) {
        row.mfaEnabled = data.mfaEnabled
        if (data.mfaSecret === null) delete row.mfaSecret
        else row.mfaSecret = data.mfaSecret
        if (data.mfaRecoveryCodes === null) delete row.mfaRecoveryCodes
        else row.mfaRecoveryCodes = [...data.mfaRecoveryCodes]
        row.updatedAt = new Date()
      }
    },
    updateStatus: async (id, status) => {
      const row = rows.get(id)
      if (row !== undefined) {
        row.status = status
        row.updatedAt = new Date()
      }
    }
  }
  return methods
}

/** The `create` method: the address is unique ignoring letter case. */
function makeCreate(
  rows: Rows,
  emailTaken: () => Error,
  newId: () => string
): (data: CreatePlatformUserData) => Promise<AuthPlatformUser> {
  return async (data) => {
    if (byEmail(rows, data.email) !== undefined) {
      throw emailTaken()
    }
    const now = new Date()
    const row: AuthPlatformUser = {
      id: newId(),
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
    return copy(row)
  }
}

/** The `list` method: newest first, filtered, paged by a cursor. */
function makeList(
  rows: Rows,
  compareIds: PlatformStoreBehavior['compareIds']
): (params: ListPlatformUsersParams) => Promise<PlatformUserPage> {
  const order = byPosition(compareIds)
  return async (params) => {
    const statuses = params.statuses
    const matching = [...rows.values()]
      .filter(
        (row) =>
          matchesText(row, params.query) &&
          (statuses === undefined || statuses.includes(row.status))
      )
      .sort((a, b) => order(positionOf(a), positionOf(b)))
    const after = decodeCursor(params.cursor)
    const rest =
      after === null ? matching : matching.filter((row) => order(positionOf(row), after) > 0)
    const page = rest.slice(0, params.limit)
    const last = page.at(-1)
    const nextCursor = rest.length > page.length && last !== undefined ? encodeCursor(last) : null
    return { items: page.map(safe), nextCursor }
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
    return {
      total: rows.size,
      byStatus: Object.fromEntries(byStatus),
      byRole: Object.fromEntries(byRole)
    }
  }
}

/** The `updateRole` method: compares the pair, then keeps the last holder of the protected role. */
function makeUpdateRole(
  rows: Rows
): (params: UpdatePlatformRoleParams) => Promise<UpdatePlatformRoleResult> {
  return async (params) => {
    const row = rows.get(params.userId)
    if (row === undefined) return 'not_found'
    if (row.role !== params.expectedRole || row.status !== params.expectedStatus) {
      return 'role_changed'
    }
    if (
      row.role === params.protectedRole &&
      params.role !== params.protectedRole &&
      !hasOtherHolder(rows, row.id, row.role, params.blockedStatuses)
    ) {
      return 'last_admin'
    }
    row.role = params.role
    row.updatedAt = new Date()
    return 'ok'
  }
}

/** The `updateStatusGuarded` method: compares the pair, then keeps the last holder of the protected role. */
function makeUpdateStatusGuarded(
  rows: Rows
): (params: UpdatePlatformStatusGuardedParams) => Promise<UpdatePlatformStatusGuardedResult> {
  return async (params) => {
    const row = rows.get(params.userId)
    if (row === undefined) return 'not_found'
    if (row.status !== params.expectedStatus || row.role !== params.expectedRole) {
      return 'status_changed'
    }
    if (
      row.role === params.protectedRole &&
      isBlocked(params.status, params.blockedStatuses) &&
      !hasOtherHolder(rows, row.id, row.role, params.blockedStatuses)
    ) {
      return 'last_admin'
    }
    row.status = params.status
    row.updatedAt = new Date()
    return 'ok'
  }
}

/** The `seed` and `reset` helpers. */
function makeHelpers(
  rows: Rows,
  newId: () => string
): Pick<InMemoryPlatformUserStore, 'seed' | 'reset'> {
  const helpers: Pick<InMemoryPlatformUserStore, 'seed' | 'reset'> = {
    seed: async (account) => {
      const row: AuthPlatformUser = {
        id: newId(),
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
      return copy(row)
    },
    reset: async () => {
      rows.clear()
    }
  }
  return helpers
}

/**
 * Creates an empty in-memory platform user store.
 *
 * @param options - The host's error for a taken address.
 * @returns A repository that implements every optional method, plus `seed` and `reset`.
 * @example
 * const store = createInMemoryPlatformUserStore({
 *   emailTaken: () => new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
 * })
 * const report = await runPlatformUserPortConformance({ repository: store, seed: store.seed, vocabulary, reset: store.reset })
 */
export function createInMemoryPlatformUserStore(
  options: InMemoryPlatformUserStoreOptions
): InMemoryPlatformUserStore {
  return buildPlatformUserStore(options, DEFAULT_BEHAVIOR)
}

/**
 * Builds the store with its own ids and id order. The entry point does not export it: a spec uses it to
 * show that the kit accepts a sound store whose ids are integers or whose order is a language collation.
 *
 * @param options - The host's error for a taken address.
 * @param behavior - How the store gives out ids and orders them.
 * @param rows - The rows the store keeps; a spec passes its own map to build a store broken in one way.
 * @returns The store.
 */
export function buildPlatformUserStore(
  options: InMemoryPlatformUserStoreOptions,
  behavior: PlatformStoreBehavior,
  rows: Map<string, AuthPlatformUser> = new Map()
): InMemoryPlatformUserStore {
  return {
    ...makeLookups(rows),
    ...makePlainUpdates(rows),
    create: makeCreate(rows, options.emailTaken, behavior.newId),
    list: makeList(rows, behavior.compareIds),
    count: makeCount(rows),
    updateRole: makeUpdateRole(rows),
    updateStatusGuarded: makeUpdateStatusGuarded(rows),
    ...makeHelpers(rows, behavior.newId)
  }
}
