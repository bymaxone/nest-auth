/**
 * @fileoverview Optional persistence port for the administrative user directory.
 *
 * The directory is a read model over the host's accounts: a keyset-paged list with filters and the
 * counts a dashboard shows. It is a port of its own, apart from `IUserRepository`, so that an existing
 * implementation keeps compiling and a host that wants no directory implements nothing.
 *
 * @layer Interface
 */

import type { SafeAuthUser } from './user-repository.interface'

/** The filters and the page every directory read takes. */
export interface ListUsersParams {
  /** The tenant the rows belong to. Every row returned MUST carry this tenant. */
  tenantId: string
  /** Case-insensitive substring over name and e-mail. 1 to 128 characters, no control characters. */
  query?: string
  /** Exact status values, in the host's vocabulary. At most 10. */
  statuses?: readonly string[]
  /** Exact role values; each is a key of `roles.hierarchy`. At most 10. */
  roles?: readonly string[]
  /** Only accounts whose e-mail is (or is not) verified. */
  emailVerified?: boolean
  /** Only accounts whose MFA is (or is not) enabled. */
  mfaEnabled?: boolean
  /** The `nextCursor` of the previous page. Opaque. */
  cursor?: string
  /** 1 to 100. */
  limit: number
}

/** One page of the directory. */
export interface UserDirectoryPage {
  /** Rows in `(createdAt DESC, id DESC)` order, without any credential field. */
  items: SafeAuthUser[]
  /** The cursor of the next page, `null` on the last. */
  nextCursor: string | null
}

/** What `count` takes: the tenant and the same text filter `list` applies. */
export interface CountUsersParams {
  /** The tenant whose accounts are counted. */
  tenantId: string
  /** Case-insensitive substring over name and e-mail, as in {@link ListUsersParams.query}. */
  query?: string
}

/** The counts a dashboard header shows. */
export interface UserDirectoryCounts {
  /** Every account that matches. */
  total: number
  /** Matching accounts by status value; a status with no account is absent. */
  byStatus: Record<string, number>
  /** Matching accounts by role value; a role with no account is absent. */
  byRole: Record<string, number>
  /** Matching accounts whose e-mail is not verified. */
  emailUnverified: number
  /** Matching accounts whose MFA is enabled. */
  mfaEnabled: number
}

/** What `listAcrossTenants` takes: the list filters, and the tenants to read when it is narrowed. */
export type ListUsersAcrossTenantsParams = Omit<ListUsersParams, 'tenantId'> & {
  /** Only these tenants, at most 50. Absent reads every tenant. */
  tenantIds?: readonly string[]
}

/**
 * The directory the administrative surface reads.
 *
 * @remarks
 * Provide it under `BYMAX_AUTH_USER_DIRECTORY_REPOSITORY` in `extraProviders`. `./testing` ships a
 * conformance suite and an in-memory reference store for it.
 */
export interface IUserDirectoryRepository {
  /**
   * One keyset page in `(createdAt DESC, id DESC)` order.
   *
   * MUST filter by `tenantId` and MUST NOT select `passwordHash`, `mfaSecret` or `mfaRecoveryCodes`. A
   * malformed or foreign cursor restarts from the first page and never widens the scope.
   */
  list(params: ListUsersParams): Promise<UserDirectoryPage>

  /** The counts of one tenant, with the same text filter `list` applies when `query` is given. */
  count(params: CountUsersParams): Promise<UserDirectoryCounts>

  /**
   * Optional. The only method of this port that is not scoped to one tenant; only
   * `listUsersAcrossTenants` calls it.
   */
  listAcrossTenants?(params: ListUsersAcrossTenantsParams): Promise<UserDirectoryPage>

  /** Optional, as {@link IUserDirectoryRepository.listAcrossTenants}: the counts of every tenant. */
  countAcrossTenants?(params: {
    query?: string
  }): Promise<UserDirectoryCounts & { tenants: number }>
}
