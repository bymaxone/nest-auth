/**
 * @fileoverview The boot checks of the platform: when it is enabled it needs a role hierarchy, and that hierarchy is
 * judged as the other hierarchies are.
 *
 * @layer Config
 */

import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import { assertArray, assertKnownChildren, assertObject } from './shape-checks'

/**
 * Requires the hierarchy of the platform when the platform is enabled, and requires it to be an object that names at least
 * one role, whose children are lists of roles it declares.
 *
 * @param platform - The platform group.
 * @param roles - The roles group, which holds `platformHierarchy`.
 * @param mfa - The `mfa` group, which `platform.mfa: 'required'` depends on.
 * @throws {Error} Naming the option and what is wrong with it.
 */
export function validatePlatformAdmin(
  platform: BymaxAuthModuleOptions['platform'],
  roles: BymaxAuthModuleOptions['roles'],
  mfa: BymaxAuthModuleOptions['mfa']
): void {
  validatePlatformMfaPolicy(platform, mfa)
  if (!platform?.enabled) return
  const hierarchy = roles.platformHierarchy
  if (!hierarchy) {
    throw new Error(
      `[BymaxAuthModule] roles.platformHierarchy is required when platform.enabled is true. ` +
        `Define the platform role hierarchy (e.g. { SUPER_ADMIN: ['SUPPORT'], SUPPORT: [] }).`
    )
  }
  assertObject('roles.platformHierarchy', hierarchy)
  const names = new Set(Object.keys(hierarchy))
  if (names.size === 0) {
    throw new Error(
      `[BymaxAuthModule] roles.platformHierarchy must not be an empty object. ` +
        `Define at least one role (e.g. { SUPER_ADMIN: [] }).`
    )
  }
  for (const [role, children] of Object.entries(hierarchy)) {
    assertArray(`roles.platformHierarchy['${role}']`, children)
    assertKnownChildren(`roles.platformHierarchy['${role}']`, children, names)
  }
}

/**
 * Refuses `platform.mfa: 'required'` where it cannot work: with the platform plane off, there is no
 * administrator to hold to it, and without the `mfa` group no administrator could enrol. A value
 * other than `'required'` is judged by the option-value check, not here.
 *
 * @param platform - The platform group.
 * @param mfa - The `mfa` group.
 * @throws {Error} Naming the options that conflict.
 */
export function validatePlatformMfaPolicy(
  platform: BymaxAuthModuleOptions['platform'],
  mfa: BymaxAuthModuleOptions['mfa']
): void {
  if (platform?.mfa !== 'required') return
  if (platform.enabled !== true) {
    throw new Error(
      `[BymaxAuthModule] platform.mfa is 'required' but platform.enabled is not true. ` +
        `Set platform.enabled to true, or remove platform.mfa.`
    )
  }
  // A group that is present is already held to both its keys by the mfa check that runs first.
  if (mfa === undefined) {
    throw new Error(
      `[BymaxAuthModule] platform.mfa is 'required' but the mfa group is not configured. ` +
        `Set mfa.encryptionKey and mfa.issuer, or set platform.mfa to 'optional'.`
    )
  }
}
