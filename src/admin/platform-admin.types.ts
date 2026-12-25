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
  lastLoginAt: string | null
  createdAt: string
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
  canList: boolean
  canCount: boolean
  canCreate: boolean
  /** `platform.mfa`: `'required'` sends a first sign-in to enrolment. */
  mfa: 'optional' | 'required'
  checkStatus: boolean
  maxPageSize: number
  defaultPageSize: number
  statuses: AdminStatuses
  roles: string[]
}
