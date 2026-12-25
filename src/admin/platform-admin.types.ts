/**
 * The shapes the platform administrator service answers with.
 *
 * Layer: types.
 *
 * Every field is a primitive the service copied itself: a hash, a secret or a recovery code has no
 * field here, so no host row can carry one out through this surface.
 */
import type { AdminStatuses } from './admin-options'

/** One platform administrator, projected to what a dashboard may show. */
export interface PlatformAdministratorView {
  id: string
  email: string
  name: string
  role: string
  status: string
  /** Whether a second factor is enrolled; the secret and the recovery codes are never read out. */
  mfaEnabled: boolean
  /** Whether the account's status is one of `blockedStatuses`, so it cannot sign in. */
  isBlocked: boolean
  /** Whether the next sign-in is sent to enrolment: `platform.mfa` is `'required'` and no factor is enrolled. */
  mfaEnrollmentRequired: boolean
  lastLoginAt: string | null
  createdAt: string
  updatedAt: string
}

/** One page of administrators and the cursor of the next, `null` on the last page. */
export interface PlatformAdministratorPage {
  items: PlatformAdministratorView[]
  nextCursor: string | null
}

/** The counts of every platform administrator. */
export interface PlatformAdministratorCounts {
  total: number
  byStatus: Record<string, number>
  byRole: Record<string, number>
}

/** What `createAdministrator` answers: the stored row, and whether this call stored it. */
export interface PlatformAdministratorCreated {
  /** `false` when the e-mail was already taken: nothing was changed and `administrator` is the existing row. */
  created: boolean
  administrator: PlatformAdministratorView
}

/** What this deployment can do on the platform plane, so a dashboard shows only that. */
export interface PlatformAdminConfig {
  isPlatformEnabled: boolean
  isRepositoryConfigured: boolean
  /**
   * Whether the platform plane is enabled and the reads, the create and the role, status and session
   * writes (`canList`, `canCount`, `canCreate`, `canChangeRole`, `canSuspend`, `canReactivate` and
   * `canRevokeSessions`) are all available. The second-factor reset and the password flags stay out, so
   * a deployment without a second factor is still managed. Like `canCreate`, it does not cover the
   * `onAdminAction` hook or an empty `roles.platformHierarchy`.
   */
  isManagementConfigured: boolean
  /** Whether the repository has `list`. It reports the repository method only. */
  canList: boolean
  /** Whether the repository has `count`. It reports the repository method only. */
  canCount: boolean
  /**
   * Whether the repository has `create`. It reports the repository method only: a create also needs an
   * `onAdminAction` hook (without one it answers `503 auth.audit_unavailable`) and a non-empty
   * `roles.platformHierarchy` (every role is refused otherwise).
   */
  canCreate: boolean
  /** Whether `changeAdministratorRole` would not answer `501`: a repository with `findById` and `updateRole`, the plane with its protected role and the platform sessions. */
  canChangeRole: boolean
  /** Whether `suspendAdministrator` would not answer `501`: a repository with `findById` and `updateStatusGuarded`, the plane with its protected role and the platform sessions. */
  canSuspend: boolean
  /** Whether `reactivateAdministrator` would not answer `501`: a repository with `findById` and `updateStatusGuarded`, the plane with its protected role and the platform sessions. */
  canReactivate: boolean
  /** Whether `revokeAdministratorSessions` would not answer `501`: a repository with `findById`, the plane with its protected role and the platform sessions. */
  canRevokeSessions: boolean
  /** Whether `resetAdministratorMfa` would not answer `501`: a repository with `findById` and `updateMfa`, the plane and the second-factor service. */
  canResetMfa: boolean
  /** Whether `setAdministratorPassword` would not answer `501`: a repository with `findById` and `updatePassword`, the plane and the platform sessions. */
  canSetPassword: boolean
  /** Whether `changeOwnPassword` would not answer `501`: a repository with `findById` and `updatePassword`, the plane, the platform sessions and the re-proof service. */
  canChangeOwnPassword: boolean
  /** `platform.mfa`: `'required'` sends a first sign-in to enrolment. */
  mfa: 'optional' | 'required'
  checkStatus: boolean
  maxPageSize: number
  defaultPageSize: number
  statuses: AdminStatuses
  /** The platform role whose last non-blocked holder is protected; `null` when the plane is disabled. */
  protectedRole: string | null
  roles: string[]
}
