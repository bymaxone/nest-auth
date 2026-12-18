/**
 * @fileoverview The audit event an administrative write hands to the `onAdminAction` hook.
 *
 * @layer Interface
 */

/** Who made an administrative call, as the audit trail names them. */
export interface AdminAuditActor {
  /** The acting user's id, or the name of the system caller (a seed script, an import job). */
  id: string
  /** The plane the acting user belongs to; absent for a system caller. */
  plane?: 'dashboard' | 'platform'
  /** The tenant a dashboard user acts in; absent for a platform user and for a system caller. */
  tenantId?: string
}

/** What an administrative call acted on. */
export interface AdminAuditTarget {
  /** The kind of object, such as `user`. */
  type: string
  /** The object's id, once it has one. */
  id?: string
  /** The tenant the object belongs to. */
  tenantId?: string
}

/** How far an administrative action got. See {@link AdminAuditEvent}. */
export type AdminAuditOutcome = 'requested' | 'succeeded' | 'failed'

/**
 * One step of an administrative write.
 *
 * Every write emits `requested` before it acts and awaits the hook: when the hook throws, does not
 * answer in five seconds, or is not registered at all, the action does not run. `succeeded` or `failed`
 * follows, best effort: a hook that fails then changes nothing about the action.
 *
 * `details` never carries an email address, a password or a raw IP address.
 */
export interface AdminAuditEvent {
  /** What was done, as `auth.<object>.<verb>`, such as `auth.user.created`. */
  action: string
  /** Who did it. */
  actor: AdminAuditActor
  /** What it was done to. */
  target: AdminAuditTarget
  /** How far the action got. */
  outcome: AdminAuditOutcome
  /** When this step happened, as an ISO-8601 UTC instant. */
  at: string
  /** Facts about the action that are safe to keep in an audit trail. */
  details?: Readonly<Record<string, string | number | boolean | null>>
}
