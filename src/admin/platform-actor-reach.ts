/**
 * @fileoverview What a platform administrator may do to another platform administrator.
 *
 * The system caller is recognised as `assertActor` recognises it, by an own `system` property that is
 * `true`, and passes both checks. Any other caller is held to them, so an actor with `system: false` or
 * with no `system` at all never skips one. Granting a role is not here: `assertPlatformRoleWithinReach`
 * answers it, so a create and a role change refuse alike.
 *
 * @layer Admin
 */

import { AUTH_ERROR_CODES, AuthException, hasRole } from '@bymax-one/nest-auth'

import type { AdminActorInput } from './admin-actor'

/** Only a platform administrator or a named system caller reaches the platform writes. */
export const PLATFORM_SCOPE = { platformOnly: true, system: true } as const

function own(source: object, key: string): unknown {
  return Object.getOwnPropertyDescriptor(source, key)?.value
}

/**
 * Refuses a platform administrator that names itself.
 *
 * @param actor - The caller, already accepted by `assertActor`.
 * @param userId - The administrator the call targets.
 * @throws {@link AuthException} `auth.forbidden` when the caller is that administrator.
 */
export function assertPlatformNotSelf(actor: AdminActorInput, userId: string): void {
  if (own(actor, 'system') === true) return
  if (own(actor, 'userId') === userId) throw new AuthException(AUTH_ERROR_CODES.FORBIDDEN)
}

/**
 * Refuses a caller whose role does not include the target's role.
 *
 * A role that is unrelated to the caller's is refused as well as a role above it: on this plane a caller
 * reaches only the roles its own includes, itself among them.
 *
 * @param actor - The caller, already accepted by `assertActor`.
 * @param targetRole - The role the target administrator holds now.
 * @param hierarchy - `roles.platformHierarchy`.
 * @throws {@link AuthException} `auth.insufficient_role` when the caller's role does not include it.
 */
export function assertPlatformOutranks(
  actor: AdminActorInput,
  targetRole: string,
  hierarchy: Readonly<Record<string, readonly string[]>>
): void {
  if (own(actor, 'system') === true) return
  const held = own(actor, 'role')
  if (
    typeof held !== 'string' ||
    !hasRole(held, targetRole, hierarchy as Record<string, string[]>)
  ) {
    throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
  }
}

/**
 * Refuses every caller but the named system caller.
 *
 * @param actor - The caller, already accepted by `assertActor`.
 * @throws {@link AuthException} `auth.forbidden` for a platform administrator.
 */
export function assertSystemCaller(actor: AdminActorInput): void {
  if (own(actor, 'system') !== true) throw new AuthException(AUTH_ERROR_CODES.FORBIDDEN)
}

/**
 * The id of the platform administrator `actor` is.
 *
 * @param actor - A caller `assertActor` accepted with `platformOnly` and no system caller.
 * @returns The administrator's own id.
 */
export function ownIdOf(actor: AdminActorInput): string {
  return String(own(actor, 'userId'))
}
