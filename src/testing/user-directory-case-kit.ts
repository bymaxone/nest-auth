/**
 * @fileoverview What every user directory conformance case is written with: the skip signal, the
 * assertion, and the kit that arranges fresh tenants and accounts through the adapter.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'

import type {
  IUserDirectoryRepository,
  ListUsersAcrossTenantsParams,
  ListUsersParams,
  UserDirectoryPage
} from '../server/interfaces/user-directory-repository.interface'
import type { SafeAuthUser } from '../server/interfaces/user-repository.interface'
import type {
  UserDirectoryPortAdapter,
  UserDirectorySeed
} from './user-directory-conformance.types'

/** The upper bound on the pages one collection follows, so an adapter whose cursor never ends fails instead of hanging. */
const MAX_PAGES = 200

/**
 * Thrown by a case that needs an optional write the adapter does not provide, while `requireAll` is
 * off. `runUserDirectoryPortConformance` reports it as skipped.
 */
export class UserDirectoryCaseSkipped extends Error {
  /** @param method - The optional method the case needs. */
  constructor(method: string) {
    super(`needs the optional \`${method}\``)
    this.name = 'UserDirectoryCaseSkipped'
  }
}

/** Rejects with a message naming the rule when the condition does not hold. */
export function expectThat(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

/** The filters of a collected read: every list parameter but the paging ones. */
export type CollectQuery = Omit<ListUsersParams, 'cursor' | 'limit'> & { limit?: number }

/** The filters of a collected across-tenants read. */
export type CollectAcrossQuery = Omit<ListUsersAcrossTenantsParams, 'cursor' | 'limit'> & {
  limit?: number
}

/** What a case arranges with and asserts through. */
export interface DirectoryKit {
  /** The adapter under test. */
  adapter: UserDirectoryPortAdapter
  /** The directory port under test. */
  directory: IUserDirectoryRepository
  /** A tenant id no other case and no earlier run has used. */
  freshTenant: () => string
  /** Stores a fresh account of the tenant, with the given fields over defaults, and returns its row. */
  seed: (tenantId: string, over?: Partial<UserDirectorySeed>) => Promise<SafeAuthUser>
  /** As `seed`, under the id the case names, or the skip when the adapter has no `seedWithId`. A case that needs it declares `applies`, so the runner never lists it without one. */
  seedWithId: (
    tenantId: string,
    id: string,
    over?: Partial<UserDirectorySeed>
  ) => Promise<SafeAuthUser>
  /** Every row a query returns, following the cursor to the end. */
  collect: (query: CollectQuery) => Promise<SafeAuthUser[]>
  /** Every row an across-tenants query returns, following the cursor to the end, or the skip. */
  collectAcross: (query: CollectAcrossQuery) => Promise<SafeAuthUser[]>
  /** The optional across-tenants count, or the skip. */
  countAcross: () => NonNullable<IUserDirectoryRepository['countAcrossTenants']>
  /** The row of one account as the directory lists it; the case fails when the directory does not list it. */
  rowOf: (tenantId: string, id: string) => Promise<SafeAuthUser>
  /** The ids of the tenant's accounts that hold the admin role in a status that is not blocked. */
  admins: (tenantId: string) => Promise<string[]>
  /** The optional role write, or the skip. */
  roleWrite: () => NonNullable<IUserDirectoryRepository['updateRole']>
  /** The optional guarded status write, or the skip. */
  statusWrite: () => NonNullable<IUserDirectoryRepository['updateStatusGuarded']>
  /** The optional guarded removal, or the skip. */
  deleteWrite: () => NonNullable<IUserDirectoryRepository['deleteGuarded']>
  /** Whether the directory still lists the account. */
  exists: (tenantId: string, id: string) => Promise<boolean>
  /** The optional guarded verified-flag write, or the skip. */
  emailWrite: () => NonNullable<IUserDirectoryRepository['updateEmailVerifiedGuarded']>
}

/** The ids of rows, sorted. */
export const sortedIds = (rows: readonly SafeAuthUser[]): string[] =>
  rows.map((row) => row.id).sort()

/** Every row a paged read returns, following the cursor to the end. */
async function collectPages(
  read: (cursor: string | undefined) => Promise<UserDirectoryPage>
): Promise<SafeAuthUser[]> {
  const rows: SafeAuthUser[] = []
  let cursor: string | undefined
  for (let pages = 0; pages < MAX_PAGES; pages += 1) {
    const answer = await read(cursor)
    rows.push(...answer.items)
    if (answer.nextCursor === null) return rows
    cursor = answer.nextCursor
  }
  throw new Error(`the cursor did not end within ${MAX_PAGES} pages`)
}

/** The optional method the adapter has, or the skip (a failure under `requireAll`). */
function needMethod<T>(requireAll: boolean, method: string, found: T | undefined): T {
  if (found !== undefined) return found
  if (requireAll) throw new Error(`the adapter has no \`${method}\`, and requireAll is set`)
  throw new UserDirectoryCaseSkipped(method)
}

/** The fresh account of a tenant, numbered and created a second after the last. */
function accountFactory(
  adapter: UserDirectoryPortAdapter
): (tenantId: string, over?: Partial<UserDirectorySeed>) => UserDirectorySeed {
  const { vocabulary } = adapter
  let sequence = 0
  return (tenantId, over = {}) => {
    sequence += 1
    return {
      tenantId,
      email: `user-${randomUUID()}@conformance.test`,
      name: `User ${sequence}`,
      role: vocabulary.memberRole,
      status: vocabulary.activeStatus,
      emailVerified: true,
      mfaEnabled: false,
      createdAt: new Date(Date.UTC(2030, 0, 1, 0, 0, sequence)),
      ...over
    }
  }
}

/** Every row `listAcrossTenants` answers for a query, following its cursor to the end. */
async function collectAcross(
  needs: <T>(method: string, found: T | undefined) => T,
  directory: UserDirectoryPortAdapter['directory'],
  query: CollectAcrossQuery
): Promise<SafeAuthUser[]> {
  const list = needs('listAcrossTenants', directory.listAcrossTenants?.bind(directory))
  return await collectPages(
    async (cursor) =>
      await list({ limit: 100, ...query, ...(cursor === undefined ? {} : { cursor }) })
  )
}

/** Builds the kit of one case over the adapter. */
export function makeDirectoryKit(
  adapter: UserDirectoryPortAdapter,
  requireAll: boolean
): DirectoryKit {
  const { directory, vocabulary } = adapter
  const account = accountFactory(adapter)
  const seed: DirectoryKit['seed'] = async (tenantId, over) =>
    await adapter.seed(account(tenantId, over))
  const collect = async (query: CollectQuery): Promise<SafeAuthUser[]> =>
    await collectPages(
      async (cursor) =>
        await directory.list({ limit: 100, ...query, ...(cursor === undefined ? {} : { cursor }) })
    )
  const needs = <T>(method: string, found: T | undefined): T =>
    needMethod(requireAll, method, found)
  return {
    adapter,
    directory,
    freshTenant: () => `conformance-${randomUUID()}`,
    seed,
    seedWithId: async (tenantId, id, over) =>
      await needs('seedWithId', adapter.seedWithId?.bind(adapter))(account(tenantId, over), id),
    collect,
    collectAcross: async (query) => await collectAcross(needs, directory, query),
    countAcross: () => needs('countAcrossTenants', directory.countAcrossTenants?.bind(directory)),
    rowOf: async (tenantId, id): Promise<SafeAuthUser> => {
      const found = (await collect({ tenantId })).find((row) => row.id === id)
      expectThat(found !== undefined, 'list must return an account that was seeded')
      return found
    },
    admins: async (tenantId) =>
      sortedIds(
        (await collect({ tenantId, roles: [vocabulary.adminRole] })).filter(
          (row) => row.status !== vocabulary.blockedStatus
        )
      ),
    roleWrite: () => needs('updateRole', directory.updateRole?.bind(directory)),
    statusWrite: () => needs('updateStatusGuarded', directory.updateStatusGuarded?.bind(directory)),
    deleteWrite: () => needs('deleteGuarded', directory.deleteGuarded?.bind(directory)),
    exists: async (tenantId, id): Promise<boolean> =>
      (await collect({ tenantId })).some((row) => row.id === id),
    emailWrite: () =>
      needs('updateEmailVerifiedGuarded', directory.updateEmailVerifiedGuarded?.bind(directory))
  }
}

/**
 * A case of the kit. `applies` leaves the case out of the list when the adapter says the rule cannot
 * arise on its backend; a case without it is listed for every adapter.
 */
export type DirectoryKitCase = {
  name: string
  run: (kit: DirectoryKit) => Promise<void>
  applies?: (adapter: UserDirectoryPortAdapter) => boolean
}
