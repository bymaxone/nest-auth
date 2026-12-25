/**
 * @fileoverview Who may call an administrative method, and what the library checks about them.
 *
 * The library authorizes nothing about WHO is allowed to call: it has no controller and no guard here.
 * It does enforce what a caller cannot be trusted to: the shape of the actor, the plane and the tenant.
 * The values come from the host's verified token, never from a request body.
 *
 * @layer Admin
 */

import { AUTH_ERROR_CODES, AuthException, hasRole } from '@bymax-one/nest-auth'
import type { AdminAuditActor } from '@bymax-one/nest-auth'

/** A signed-in administrator, as the host's guard established them. */
export interface AdminActor {
  /** The plane the administrator signed in on. */
  plane: 'dashboard' | 'platform'
  /** The administrator's user id. */
  userId: string
  /** The administrator's role, for the audit trail. */
  role: string
  /** The tenant a dashboard administrator belongs to. Required on the dashboard plane, absent on the platform one. */
  tenantId?: string
}

/** The host's own code acting with no user: a seed script, an import job, a scheduled finalizer. */
export interface SystemActor {
  /** Marks the actor as the system. */
  system: true
  /** A name for the audit trail, 1 to 200 characters, no control characters. */
  name: string
}

/** Either kind of caller an administrative method takes. */
export type AdminActorInput = AdminActor | SystemActor

/** What a method requires of its caller, beyond the shape of the actor. */
export interface AdminScope {
  /** The tenant the call acts in. A dashboard actor must belong to it. */
  tenantId?: string
  /** The method acts in a tenant, so a call that names none is refused rather than passed on. */
  requireTenant?: boolean
  /** Only a platform administrator may call. */
  platformOnly?: boolean
  /** The system caller may call. */
  system?: boolean
}

/** Longest id, role or name accepted. */
const MAX_LENGTH = 200

/** Longest tenant id the authentication routes accept, counted in characters as their `@MaxLength` does. */
const MAX_TENANT = 128

/** One to 200 characters, none a control character or an unpaired surrogate. */
const PRINTABLE = new RegExp(`^[^\\p{Cc}\\p{Cs}]{1,${MAX_LENGTH}}$`, 'u')

/** One to 128 characters, none a control character or an unpaired surrogate. */
const TENANT = new RegExp(`^[^\\p{Cc}\\p{Cs}]{1,${MAX_TENANT}}$`, 'u')

/** The value of an own property, so a key planted on `Object.prototype` is never read. */
function own(source: object, key: string): unknown {
  return Object.getOwnPropertyDescriptor(source, key)?.value
}

/** Whether `value` is printable text of an accepted length. */
function printable(value: unknown): value is string {
  return typeof value === 'string' && PRINTABLE.test(value)
}

/** Whether `value` is a tenant id the authentication routes would also accept. */
function tenantOf(value: unknown): value is string {
  return typeof value === 'string' && TENANT.test(value)
}

/** The refusal for an actor or a scope that is not shaped right. */
function malformed(): AuthException {
  return new AuthException(AUTH_ERROR_CODES.VALIDATION)
}

/** The refusal for a well-formed caller that may not make this call. */
function forbidden(): AuthException {
  return new AuthException(AUTH_ERROR_CODES.FORBIDDEN)
}

/** The audit actor of a system caller, or a refusal. */
function systemActor(actor: object, scope: AdminScope): AdminAuditActor {
  const name = own(actor, 'name')
  if (!printable(name) || name.trim() === '') throw malformed()
  if (scope.system !== true) throw forbidden()
  return { id: name }
}

/** The audit actor of an administrator, or a refusal. */
function adminActor(actor: object, scope: AdminScope): AdminAuditActor {
  const plane = own(actor, 'plane')
  const userId = own(actor, 'userId')
  const role = own(actor, 'role')
  const tenantId = own(actor, 'tenantId')
  if (plane !== 'dashboard' && plane !== 'platform') throw malformed()
  if (!printable(userId) || !printable(role)) throw malformed()
  if (plane === 'platform') {
    if (tenantId !== undefined) throw malformed()
    return { id: userId, plane }
  }
  if (!printable(tenantId)) throw malformed()
  if (scope.platformOnly === true || scope.tenantId !== tenantId) throw forbidden()
  return { id: userId, plane, tenantId }
}

/**
 * Checks the caller of an administrative method and names them for the audit trail.
 *
 * - A value that is not an actor, or an id, role, name or tenant outside 1 to 200 printable characters,
 *   answers `400 auth.validation`.
 * - A dashboard administrator may act only in their own tenant; a platform administrator may name any
 *   tenant. A dashboard administrator calling a platform-only method, or a method naming no tenant,
 *   answers `403 auth.forbidden`.
 * - A call tenant must also be one the authentication routes accept: at most 128 characters, so an account
 *   made here can sign in, verify its address and reset its password.
 * - A method that declares `requireTenant` refuses a call that names no tenant, for every kind of caller.
 * - The system caller may call only the methods that declare it, and answers `403 auth.forbidden` elsewhere.
 *
 * @param actor - The caller, from the host's verified token.
 * @param scope - What the method requires.
 * @returns The caller as the audit trail names them.
 */
export function assertActor(actor: unknown, scope: AdminScope): AdminAuditActor {
  if (typeof actor !== 'object' || actor === null) throw malformed()
  const named = scope.tenantId !== undefined
  if ((named || scope.requireTenant === true) && !tenantOf(scope.tenantId)) throw malformed()
  return own(actor, 'system') === true ? systemActor(actor, scope) : adminActor(actor, scope)
}

/**
 * Refuses a role that outranks the dashboard administrator who sets it.
 *
 * A role the hierarchy does not name answers `400 auth.validation` for every caller, the platform
 * administrator and the system caller included. A dashboard administrator may set a role they hold or one their
 * own role includes in `roles.hierarchy`, as an invitation does, and a role above theirs answers
 * `403 auth.forbidden`; a platform administrator and the system caller keep the full range of named roles.
 * Call it for every administrative write that sets a role, before the audit trail and the provisioner.
 *
 * @param actor - The caller, already accepted by {@link assertActor}.
 * @param role - The role the write sets, or `undefined` when it sets none.
 * @param hierarchy - The tenant role hierarchy, `roles.hierarchy`.
 */
export function assertRoleWithinReach(
  actor: AdminActorInput,
  role: string | undefined,
  hierarchy: Record<string, string[]>
): void {
  if (role === undefined) return
  if (!Object.hasOwn(hierarchy, role)) throw malformed()
  if (own(actor, 'system') === true || own(actor, 'plane') === 'platform') return
  if (!hasRole(String(own(actor, 'role')), role, hierarchy)) throw forbidden()
}

/**
 * Refuses a platform role that outranks the caller who grants it.
 *
 * The system caller, recognised as {@link assertActor} does (an own `system` property that is `true`),
 * may grant any role. A platform administrator may grant a role they hold or one their own role includes in
 * `roles.platformHierarchy`; a role above theirs answers `403 auth.forbidden`. An actor that is neither
 * answers `403` as well, so a caller with `system: false` never skips the check. Call it after
 * {@link assertActor} and before the audit trail.
 *
 * @param actor - The caller, already accepted by {@link assertActor}.
 * @param role - The platform role the write sets.
 * @param hierarchy - The platform role hierarchy, `roles.platformHierarchy`.
 */
export function assertPlatformRoleWithinReach(
  actor: AdminActorInput,
  role: string,
  hierarchy: Readonly<Record<string, readonly string[]>>
): void {
  if (own(actor, 'system') === true) return
  const held = own(actor, 'role')
  if (typeof held !== 'string' || !hasRole(held, role, hierarchy as Record<string, string[]>)) {
    throw forbidden()
  }
}
