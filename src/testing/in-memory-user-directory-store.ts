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
  /** Stores an account as given and returns the row. */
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
const newestFirst = (a: SafeAuthUser, b: SafeAuthUser): number =>
  b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)

const encodeCursor = (row: SafeAuthUser): string =>
  Buffer.from(JSON.stringify([row.tenantId, row.createdAt.getTime(), row.id])).toString('base64url')

/** The position a cursor names, or `null` for a malformed one or one minted for another tenant. */
function decodeCursor(cursor: string, tenantId: string): { at: number; id: string } | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (!Array.isArray(parsed) || parsed.length !== 3) return null
    const [owner, at, id] = parsed as unknown[]
    if (owner !== tenantId || typeof at !== 'number' || typeof id !== 'string') return null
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

const matchesFilters = (row: SafeAuthUser, p: ListUsersParams): boolean =>
  row.tenantId === p.tenantId &&
  matchesText(row, p.query) &&
  (p.statuses === undefined || p.statuses.includes(row.status)) &&
  (p.roles === undefined || p.roles.includes(row.role)) &&
  (p.emailVerified === undefined || row.emailVerified === p.emailVerified) &&
  (p.mfaEnabled === undefined || row.mfaEnabled === p.mfaEnabled)

const tally = (values: string[]): Record<string, number> => {
  const out: Record<string, number> = {}
  for (const value of values) out[value] = (out[value] ?? 0) + 1
  return out
}

/** Whether another account of the tenant would still hold the protected role outside a blocked status. */
function hasOtherHolder(
  rows: Iterable<SafeAuthUser>,
  user: SafeAuthUser,
  protectedRole: string,
  blocked: readonly string[]
): boolean {
  for (const row of rows) {
    if (
      row.tenantId === user.tenantId &&
      row.id !== user.id &&
      row.role === protectedRole &&
      !blocked.includes(row.status)
    ) {
      return true
    }
  }
  return false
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
  const rows = new Map<string, SafeAuthUser>()
  const find = (tenantId: string, userId: string): SafeAuthUser | undefined => {
    const row = rows.get(userId)
    return row?.tenantId === tenantId ? row : undefined
  }
  const list = async (params: ListUsersParams): Promise<UserDirectoryPage> => {
    const position =
      params.cursor === undefined ? null : decodeCursor(params.cursor, params.tenantId)
    const ordered = [...rows.values()].filter((r) => matchesFilters(r, params)).sort(newestFirst)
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
      nextCursor: after.length > items.length && last !== undefined ? encodeCursor(last) : null
    }
  }
  const count: IUserDirectoryRepository['count'] = async ({ tenantId, query }) => {
    const matching = [...rows.values()].filter((r) =>
      matchesFilters(r, { tenantId, limit: 1, ...(query === undefined ? {} : { query }) })
    )
    const out: UserDirectoryCounts = {
      total: matching.length,
      byStatus: tally(matching.map((r) => r.status)),
      byRole: tally(matching.map((r) => r.role)),
      emailUnverified: matching.filter((r) => !r.emailVerified).length,
      mfaEnabled: matching.filter((r) => r.mfaEnabled).length
    }
    return await Promise.resolve(out)
  }
  const updateRole: NonNullable<IUserDirectoryRepository['updateRole']> = async (p) => {
    const user = find(p.tenantId, p.userId)
    if (user === undefined) return await Promise.resolve('not_found')
    if (user.role !== p.expectedRole || user.status !== p.expectedStatus) return 'role_changed'
    const guarded =
      p.protectedRole !== undefined && user.role === p.protectedRole && p.role !== p.protectedRole
    if (
      p.protectedRole !== undefined &&
      guarded &&
      !hasOtherHolder(rows.values(), user, p.protectedRole, p.blockedStatuses ?? [])
    ) {
      return 'last_admin'
    }
    user.role = p.role
    return 'ok'
  }
  const updateStatusGuarded: NonNullable<IUserDirectoryRepository['updateStatusGuarded']> = async (
    p
  ) => {
    const user = find(p.tenantId, p.userId)
    if (user === undefined) return await Promise.resolve('not_found')
    if (user.status !== p.expectedStatus || user.role !== p.expectedRole) return 'status_changed'
    const blocked = p.blockedStatuses ?? []
    const guarded =
      p.protectedRole !== undefined && user.role === p.protectedRole && blocked.includes(p.status)
    if (
      p.protectedRole !== undefined &&
      guarded &&
      !hasOtherHolder(rows.values(), user, p.protectedRole, blocked)
    ) {
      return 'last_admin'
    }
    user.status = p.status
    return 'ok'
  }
  const directory: IUserDirectoryRepository = { list, count, updateRole, updateStatusGuarded }
  const seed = async (account: UserDirectorySeed): Promise<SafeAuthUser> => {
    const row: SafeAuthUser = { ...account, id: randomUUID(), lastLoginAt: null }
    rows.set(row.id, row)
    return await Promise.resolve(copy(row))
  }
  const reset = async (): Promise<void> => {
    rows.clear()
    await Promise.resolve()
  }
  return {
    directory,
    seed,
    reset,
    adapter: {
      directory,
      seed,
      reset,
      vocabulary: {
        adminRole: 'admin',
        memberRole: 'member',
        activeStatus: 'active',
        blockedStatus: 'suspended'
      }
    }
  }
}
