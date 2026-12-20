/**
 * @fileoverview What a dashboard actor may do to another account of its tenant.
 *
 * A platform or system actor is not subject to the dashboard hierarchy, so every check here passes for it.
 *
 * @layer Admin
 */

import { AUTH_ERROR_CODES, AuthException, hasRole } from '@bymax-one/nest-auth'

import type { AdminActorInput } from './admin-actor'

type Hierarchy = Readonly<Record<string, string[]>>

function own(source: object, key: string): unknown {
  return Object.getOwnPropertyDescriptor(source, key)?.value
}

/** The identity of a dashboard actor, or `null` for a platform or system actor. */
function dashboardActor(actor: AdminActorInput): { userId: string; role: string } | null {
  if (own(actor, 'plane') !== 'dashboard') return null
  return { userId: String(own(actor, 'userId')), role: String(own(actor, 'role')) }
}

/**
 * Refuses a dashboard actor that names itself.
 *
 * @param actor - The caller.
 * @param userId - The account the call targets.
 * @throws {@link AuthException} `auth.forbidden` when they are the same account.
 */
export function assertNotSelf(actor: AdminActorInput, userId: string): void {
  if (dashboardActor(actor)?.userId === userId) throw new AuthException(AUTH_ERROR_CODES.FORBIDDEN)
}

/**
 * Refuses a dashboard actor whose target holds a role that includes the actor's own and differs from it.
 *
 * @param actor - The caller.
 * @param targetRole - The role the target account holds.
 * @param hierarchy - The role hierarchy.
 * @throws {@link AuthException} `auth.insufficient_role` when the target outranks the actor.
 */
export function assertOutranks(
  actor: AdminActorInput,
  targetRole: string,
  hierarchy: Hierarchy
): void {
  const me = dashboardActor(actor)
  if (me !== null && targetRole !== me.role && hasRole(targetRole, me.role, hierarchy)) {
    throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
  }
}

/**
 * Refuses a dashboard actor that grants a role its own role does not include.
 *
 * @param actor - The caller.
 * @param role - The role to grant.
 * @param hierarchy - The role hierarchy.
 * @throws {@link AuthException} `auth.insufficient_role` when the actor's role does not include `role`.
 */
export function assertMayGrant(actor: AdminActorInput, role: string, hierarchy: Hierarchy): void {
  const me = dashboardActor(actor)
  if (me !== null && !hasRole(me.role, role, hierarchy)) {
    throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
  }
}
