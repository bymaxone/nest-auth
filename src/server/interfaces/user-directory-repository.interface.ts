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
  /**
   * Rows in `(createdAt DESC, id DESC)` order, without any credential field; a listing across tenants adds
   * `tenantId DESC`.
   */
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
 * What `updateRole` takes: one account, the role and status it must still hold, and the role to give it.
 */
export interface UpdateUserRoleParams {
  /** The tenant the account belongs to. An account of another tenant answers `'not_found'`. */
  tenantId: string
  /** The account to change. */
  userId: string
  /** The role the account must hold now; any other value leaves it untouched and answers `'role_changed'`. */
  expectedRole: string
  /** The status the account must hold now; any other value leaves it untouched and answers `'role_changed'`. */
  expectedStatus: string
  /** The role to write. */
  role: string
  /**
   * The role the tenant must keep at least one active holder of. When the account holds it and no other
   * account in a non-blocked status would hold a role that includes it after the write, nothing is written
   * and the answer is `'last_admin'`.
   */
  protectedRole?: string
  /**
   * The statuses that count as blocked in the host's vocabulary. A status is blocked when it equals an
   * entry ignoring letter case, as sign-in compares them. The status of every other holder of
   * `protectedRole` is compared that way; this call writes no status.
   */
  blockedStatuses?: readonly string[]
}

/** How `updateRole` ended. */
export type UpdateUserRoleResult = 'ok' | 'not_found' | 'role_changed' | 'last_admin'

/**
 * What `updateStatusGuarded` takes: one account, the status and role it must still hold, and the status to
 * give it.
 */
export interface UpdateUserStatusGuardedParams {
  /** The tenant the account belongs to. An account of another tenant answers `'not_found'`. */
  tenantId: string
  /** The account to change. */
  userId: string
  /** The status the account must hold now; any other value leaves it untouched and answers `'status_changed'`. */
  expectedStatus: string
  /** The role the account must hold now; any other value leaves it untouched and answers `'status_changed'`. */
  expectedRole: string
  /** The status to write. */
  status: string
  /**
   * The role the tenant must keep at least one active holder of. When `status` is blocked, the account holds
   * this role and no other non-blocked account would, nothing is written and the answer is `'last_admin'`.
   */
  protectedRole?: string
  /**
   * The statuses that count as blocked in the host's vocabulary. A status is blocked when it equals an
   * entry ignoring letter case, as sign-in compares them. Both the status this call writes and the status
   * of every other holder of `protectedRole` are compared that way.
   */
  blockedStatuses?: readonly string[]
}

/** How `updateStatusGuarded` ended. */
export type UpdateUserStatusGuardedResult = 'ok' | 'not_found' | 'status_changed' | 'last_admin'

/**
 * What `deleteGuarded` takes: one account and, when the tenant must keep a holder of a role, which role and
 * which statuses are blocked.
 */
export interface DeleteUserGuardedParams {
  /** The tenant the account belongs to. An account of another tenant answers `'not_found'`. */
  tenantId: string
  /** The account to remove. */
  userId: string
  /**
   * The role the account must still hold; any other role removes nothing and answers `'role_changed'`,
   * so a removal is never decided on a role the caller did not read. It is checked before the last-holder
   * rule, in the same transaction as the removal.
   */
  expectedRole: string
  /**
   * The role the tenant must keep at least one active holder of. When the account holds this role in a
   * status that is not blocked and no other non-blocked account would, nothing is removed and the answer is
   * `'last_admin'`. The check reads the role and the status the account holds at the moment of the removal.
   */
  protectedRole?: string
  /**
   * The statuses that count as blocked in the host's vocabulary. A status is blocked when it equals an
   * entry ignoring letter case, as sign-in compares them. Both the status the account holds and the status
   * of every other holder of `protectedRole` are compared that way; this call writes no status.
   */
  blockedStatuses?: readonly string[]
}

/** How `deleteGuarded` ended. */
export type DeleteUserGuardedResult = 'ok' | 'not_found' | 'role_changed' | 'last_admin'

/**
 * What `updateEmailVerifiedGuarded` takes: one account, the verified flag and the role it must still hold, and
 * the flag to give it.
 */
export interface UpdateEmailVerifiedGuardedParams {
  /** The tenant the account belongs to. An account of another tenant answers `'not_found'`. */
  tenantId: string
  /** The account to change. */
  userId: string
  /** The flag the account must hold now; any other value leaves it untouched and answers `'email_verified_changed'`. */
  expectedEmailVerified: boolean
  /**
   * The role the account must still hold; any other role leaves it untouched and answers `'role_changed'`, so
   * a write is never decided on a role the caller did not read. When both the flag and the role differ, either
   * answer is valid.
   */
  expectedRole: string
  /** The flag to write. */
  emailVerified: boolean
}

/** How `updateEmailVerifiedGuarded` ended. */
export type UpdateEmailVerifiedGuardedResult =
  'ok' | 'not_found' | 'email_verified_changed' | 'role_changed'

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
   *
   * The order MUST be total across tenants: `(createdAt DESC, id DESC, tenantId DESC)`. User ids may repeat
   * across tenants (see {@link IUserRepository.findById}), so two rows can share both `createdAt` and `id`. A
   * cursor of that instant and id alone drops one of two such rows at a page boundary, so the cursor must also
   * name the tenant. `list` is scoped to one tenant and keeps `(createdAt DESC, id DESC)`.
   */
  listAcrossTenants?(params: ListUsersAcrossTenantsParams): Promise<UserDirectoryPage>

  /** Optional, as {@link IUserDirectoryRepository.listAcrossTenants}: the counts of every tenant. */
  countAcrossTenants?(params: {
    query?: string
  }): Promise<UserDirectoryCounts & { tenants: number }>

  /**
   * Optional. Compare-and-set on the role and the status together, decided inside one transaction with the
   * last-holder check, so two concurrent demotions can never leave the tenant without a holder of
   * `protectedRole`.
   */
  updateRole?(params: UpdateUserRoleParams): Promise<UpdateUserRoleResult>

  /**
   * Optional. Compare-and-set on the status and the role together, with the same last-holder check when the
   * new status is blocked.
   */
  updateStatusGuarded?(
    params: UpdateUserStatusGuardedParams
  ): Promise<UpdateUserStatusGuardedResult>

  /**
   * Optional. Removes (or anonymises) the account, the way `IUserRepository.delete` does, and decides in the
   * same transaction whether the account is the last non-blocked holder of `protectedRole`, so two
   * concurrent removals of the last two holders can never leave the tenant without one. An account that holds
   * a role other than `expectedRole` is not removed and the answer is `'role_changed'`. Without it the
   * administrative `deleteUser` is not available: a check made apart from the removal would be racy.
   */
  deleteGuarded?(params: DeleteUserGuardedParams): Promise<DeleteUserGuardedResult>

  /**
   * Optional. Compare-and-set on the verified flag and the role together, in one write: a write whose
   * `expectedEmailVerified` no longer matches the stored flag changes nothing and answers
   * `'email_verified_changed'`, and one whose `expectedRole` no longer matches the stored role changes nothing
   * and answers `'role_changed'`, so no write is decided on a flag or a role the caller did not read. The
   * administrative action then reads the account again, checks the actor against the role it holds now and
   * tries again, so a verification that completes before a retry is followed by the unverified write that was
   * asked for. Known limit: when it is absent the administrative action that marks an address unverified
   * falls back to the unguarded `IUserRepository.updateEmailVerified`, and that write keeps last-write-wins
   * on the flag and on the role the actor was checked against.
   */
  updateEmailVerifiedGuarded?(
    params: UpdateEmailVerifiedGuardedParams
  ): Promise<UpdateEmailVerifiedGuardedResult>
}
