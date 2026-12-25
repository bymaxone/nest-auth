/**
 * @fileoverview The role whose last active holder an administrative write may not remove.
 *
 * @layer Admin
 */

/** Injection token of the resolved protected role. */
export const BYMAX_AUTH_ADMIN_PROTECTED_ROLE = Symbol('BYMAX_AUTH_ADMIN_PROTECTED_ROLE')

/**
 * Resolves the protected role against the role hierarchy.
 *
 * @param given - The role the host names, or `undefined` to use the one role that includes every other.
 * @param hierarchy - The denormalized role hierarchy of the authentication module.
 * @param scope - Names the plane in an error message: `'roles.hierarchy'` (default) or `'roles.platformHierarchy'`.
 * @param option - Names the option in an error message: `'protectedRole'` (default) or `'platform.protectedRole'`.
 * @returns The protected role.
 * @throws {Error} When the given role is not a role of the hierarchy, or when none or more than one role
 *   includes every other and none was given.
 */
export function resolveProtectedRole(
  given: string | undefined,
  hierarchy: Readonly<Record<string, readonly string[]>>,
  scope = 'roles.hierarchy',
  option = 'protectedRole'
): string {
  const roles = Object.keys(hierarchy)
  if (given !== undefined) {
    if (typeof given !== 'string' || given.trim() === '' || !roles.includes(given)) {
      throw new Error(
        `BymaxAuthAdminModule: ${option} ${JSON.stringify(given)} is not a role of ${scope}.`
      )
    }
    return given
  }
  const covering = Object.entries(hierarchy).filter(([role, included]) =>
    roles.every((other) => other === role || included.includes(other))
  )
  const [first, ...rest] = covering
  const only = first?.[0]
  if (only === undefined || rest.length > 0) {
    throw new Error(
      `BymaxAuthAdminModule: ${option} is not set and no single role of ${scope} includes every other.`
    )
  }
  return only
}
