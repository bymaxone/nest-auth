/**
 * @fileoverview An in-memory implementation of the user directory port, for tests and as a
 * reference for what a host's transactional repository must answer.
 *
 * NOT FOR PRODUCTION: it keeps everything in process memory, loses it on restart and is not shared
 * between processes. Every write runs to completion without awaiting anything, so each call is
 * atomic with respect to the others, the property a host gets from a database transaction.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'

import type {
  IUserDirectoryRepository,
  ListUsersParams,
  UserDirectoryCounts,
  UserDirectoryPage
} from '../server/interfaces/user-directory-repository.interface'
import type { SafeAuthUser } from '../server/interfaces/user-repository.interface'
import type {
  UserDirectoryPortAdapter,
  UserDirectorySeed
} from './user-directory-conformance.types'

/** The directory and the handles a test uses around it. */
export interface InMemoryUserDirectoryStore {
  /** The directory port, including the guarded writes. */
  directory: IUserDirectoryRepository
  /** Stores the safe fields of an account, with its date copied, and returns the row. */
  seed: (account: UserDirectorySeed) => Promise<SafeAuthUser>
  /** Forgets every account. */
  reset: () => Promise<void>
  /** The adapter the conformance kit takes, over this store, with its `admin`, `member`, `active` and `suspended` values. */
  adapter: UserDirectoryPortAdapter
}

/** A row the store holds is never handed out: a caller changes the copy. */
const copy = (row: SafeAuthUser): SafeAuthUser => ({
  ...row,
  createdAt: new Date(row.createdAt.getTime())
})

/** Newest first, ties broken by the larger id first. */
function newestFirst(rows: SafeAuthUser[]): SafeAuthUser[] {
  const ids = rows.map((r) => r.id).sort()
  const rankOf = (row: SafeAuthUser): number => ids.indexOf(row.id)
  return [...rows].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime() || rankOf(b) - rankOf(a)
  )
}

/** The scope a cursor is minted for: a tenant id, or `null` for the across-tenants list, which no tenant id equals. */
type CursorScope = string | null

const encodeCursor = (row: SafeAuthUser, owner: CursorScope): string =>
  Buffer.from(JSON.stringify([owner, row.createdAt.getTime(), row.id])).toString('base64url')

/** The position a cursor names, or `null` for a malformed one or one minted for another scope. */
function decodeCursor(cursor: string, scope: CursorScope): { at: number; id: string } | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    const [owner, at, id] = parsed as unknown[]
    if (owner !== scope || typeof at !== 'number' || typeof id !== 'string') return null
    return { at, id }
  } catch {
    return null
  }
}

const matchesText = (row: SafeAuthUser, query: string | undefined): boolean => {
  if (query === undefined) return true
  const needle = query.toLowerCase()
  return row.name.toLowerCase().includes(needle) || row.email.toLowerCase().includes(needle)
}

const matchesFilters = (row: SafeAuthUser, p: Omit<ListUsersParams, 'tenantId'>): boolean =>
  matchesText(row, p.query) &&
  (p.statuses === undefined || p.statuses.includes(row.status)) &&
  (p.roles === undefined || p.roles.includes(row.role)) &&
  (p.emailVerified === undefined || row.emailVerified === p.emailVerified) &&
  (p.mfaEnabled === undefined || row.mfaEnabled === p.mfaEnabled)

const tally = (values: string[]): Record<string, number> =>
  Object.fromEntries(
    [...new Set(values)].map((value) => [value, values.filter((v) => v === value).length])
  )

/** Whether `status` is one of `blocked`, ignoring letter case, as sign-in decides it. */
function isBlockedStatus(status: string, blocked: readonly string[] | undefined): boolean {
  const lower = status.toLowerCase()
  return blocked?.some((entry) => entry.toLowerCase() === lower) === true
}

/** Whether another account of the tenant would still hold the protected role outside a blocked status. */
function hasOtherHolder(
  rows: Iterable<SafeAuthUser>,
  user: SafeAuthUser,
  protectedRole: string,
  blocked: readonly string[] | undefined
): boolean {
  for (const row of rows) {
    if (
      row.tenantId === user.tenantId &&
      row.id !== user.id &&
      row.role === protectedRole &&
      !isBlockedStatus(row.status, blocked)
    ) {
      return true
    }
  }
  return false
}

type Rows = Map<string, SafeAuthUser>

const find = (rows: Rows, tenantId: string, userId: string): SafeAuthUser | undefined => {
  const row = rows.get(userId)
  return row?.tenantId === tenantId ? row : undefined
}

/** One keyset page over the rows that pass `inScope` and the filters, its cursor minted for `owner`. */
function pageOf(
  rows: Rows,
  inScope: (row: SafeAuthUser) => boolean,
  owner: CursorScope,
  params: Omit<ListUsersParams, 'tenantId'>
): UserDirectoryPage {
  const position = params.cursor === undefined ? null : decodeCursor(params.cursor, owner)
  const ordered = newestFirst(
    [...rows.values()].filter((r) => inScope(r) && matchesFilters(r, params))
  )
  const after =
    position === null
      ? ordered
      : ordered.filter(
          (r) =>
            r.createdAt.getTime() < position.at ||
            (r.createdAt.getTime() === position.at && r.id < position.id)
        )
  const items = after.slice(0, params.limit)
  const last = items[items.length - 1]
  return {
    items: items.map(copy),
    nextCursor: after.length > items.length && last !== undefined ? encodeCursor(last, owner) : null
  }
}

const countsOf = (matching: SafeAuthUser[]): UserDirectoryCounts => ({
  total: matching.length,
  byStatus: tally(matching.map((r) => r.status)),
  byRole: tally(matching.map((r) => r.role)),
  emailUnverified: matching.filter((r) => !r.emailVerified).length,
  mfaEnabled: matching.filter((r) => r.mfaEnabled).length
})

const makeList =
  (rows: Rows): IUserDirectoryRepository['list'] =>
  async (params) =>
    pageOf(rows, (r) => r.tenantId === params.tenantId, params.tenantId, params)

const makeListAcross =
  (rows: Rows): NonNullable<IUserDirectoryRepository['listAcrossTenants']> =>
  async (params) =>
    pageOf(
      rows,
      (r) => params.tenantIds === undefined || params.tenantIds.includes(r.tenantId),
      null,
      params
    )

const makeCount =
  (rows: Rows): IUserDirectoryRepository['count'] =>
  async ({ tenantId, query }) =>
    countsOf([...rows.values()].filter((r) => r.tenantId === tenantId && matchesText(r, query)))

const makeCountAcross =
  (rows: Rows): NonNullable<IUserDirectoryRepository['countAcrossTenants']> =>
  async ({ query }) => {
    const matching = [...rows.values()].filter((r) => matchesText(r, query))
    return { ...countsOf(matching), tenants: new Set(matching.map((r) => r.tenantId)).size }
  }

const makeUpdateRole =
  (rows: Rows): NonNullable<IUserDirectoryRepository['updateRole']> =>
  async (p) => {
    const user = find(rows, p.tenantId, p.userId)
    if (user === undefined) return 'not_found'
    if (user.role !== p.expectedRole || user.status !== p.expectedStatus) return 'role_changed'
    if (
      user.role === p.protectedRole &&
      p.role !== user.role &&
      !hasOtherHolder(rows.values(), user, user.role, p.blockedStatuses)
    ) {
      return 'last_admin'
    }
    user.role = p.role
    return 'ok'
  }

const makeUpdateStatus =
  (rows: Rows): NonNullable<IUserDirectoryRepository['updateStatusGuarded']> =>
  async (p) => {
    const user = find(rows, p.tenantId, p.userId)
    if (user === undefined) return 'not_found'
    if (user.status !== p.expectedStatus || user.role !== p.expectedRole) return 'status_changed'
    if (
      user.role === p.protectedRole &&
      isBlockedStatus(p.status, p.blockedStatuses) &&
      !hasOtherHolder(rows.values(), user, user.role, p.blockedStatuses)
    ) {
      return 'last_admin'
    }
    user.status = p.status
    return 'ok'
  }

const makeDelete =
  (rows: Rows): NonNullable<IUserDirectoryRepository['deleteGuarded']> =>
  async (p) => {
    const user = find(rows, p.tenantId, p.userId)
    if (user === undefined) return 'not_found'
    if (user.role !== p.expectedRole) return 'role_changed'
    if (
      user.role === p.protectedRole &&
      !isBlockedStatus(user.status, p.blockedStatuses) &&
      !hasOtherHolder(rows.values(), user, user.role, p.blockedStatuses)
    ) {
      return 'last_admin'
    }
    rows.delete(user.id)
    return 'ok'
  }

const makeUpdateEmailVerified =
  (rows: Rows): NonNullable<IUserDirectoryRepository['updateEmailVerifiedGuarded']> =>
  async (p) => {
    const user = find(rows, p.tenantId, p.userId)
    if (user === undefined) return 'not_found'
    if (user.role !== p.expectedRole) return 'role_changed'
    if (user.emailVerified !== p.expectedEmailVerified) return 'email_verified_changed'
    user.emailVerified = p.emailVerified
    return 'ok'
  }

/**
 * Creates an empty in-memory user directory.
 *
 * @returns The directory port, a way to store accounts, a reset and a ready conformance adapter.
 * @example
 * const store = createInMemoryUserDirectoryStore()
 * const report = await runUserDirectoryPortConformance(store.adapter)
 */
export function createInMemoryUserDirectoryStore(): InMemoryUserDirectoryStore {
  const rows: Rows = new Map()
  const directory: IUserDirectoryRepository = {
    list: makeList(rows),
    count: makeCount(rows),
    listAcrossTenants: makeListAcross(rows),
    countAcrossTenants: makeCountAcross(rows),
    updateRole: makeUpdateRole(rows),
    updateStatusGuarded: makeUpdateStatus(rows),
    deleteGuarded: makeDelete(rows),
    updateEmailVerifiedGuarded: makeUpdateEmailVerified(rows)
  }
  const seed = async (account: UserDirectorySeed): Promise<SafeAuthUser> => {
    const row: SafeAuthUser = {
      id: randomUUID(),
      tenantId: account.tenantId,
      email: account.email,
      name: account.name,
      role: account.role,
      status: account.status,
      emailVerified: account.emailVerified,
      mfaEnabled: account.mfaEnabled,
      lastLoginAt: null,
      createdAt: new Date(account.createdAt.getTime())
    }
    rows.set(row.id, row)
    return copy(row)
  }
  const reset = async (): Promise<void> => {
    rows.clear()
  }
  const vocabulary = {
    adminRole: 'admin',
    memberRole: 'member',
    activeStatus: 'active',
    blockedStatus: 'suspended'
  }
  return { directory, seed, reset, adapter: { directory, seed, reset, vocabulary } }
}
