/**
 * @fileoverview The boot check of `invitations.requiredRole`.
 *
 * @layer Config
 */

import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'

/**
 * Requires `invitations.requiredRole`, when set, to be a role the hierarchy declares.
 *
 * A role no one holds would lock every caller out of both routes, and a misspelt one would do it
 * silently. Nothing is checked while the option is unset.
 *
 * @param invitations - The invitations group as supplied.
 * @param roles - The roles group, which holds `hierarchy`.
 * @throws {Error} When the value is not a declared role.
 */
export function validateInvitationRequiredRole(
  invitations: BymaxAuthModuleOptions['invitations'],
  roles: BymaxAuthModuleOptions['roles']
): void {
  const required = invitations?.requiredRole
  if (required === undefined) return
  if (typeof required !== 'string' || !Object.keys(roles.hierarchy).includes(required)) {
    throw new Error(
      `[BymaxAuthModule] invitations.requiredRole must name a role declared in roles.hierarchy.`
    )
  }
}
