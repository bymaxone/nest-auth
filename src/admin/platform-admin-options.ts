/**
 * The platform plane's options and injection tokens.
 *
 * Layer: configuration.
 *
 * The platform plane keeps its own status names and protected role: a platform administrator is not a
 * tenant user, and the role hierarchy it is judged against is `roles.platformHierarchy`.
 */
import type { ResolvedOptions } from '@bymax-one/nest-auth'

import { assertKnownKeys } from './admin-options'
import type { AdminStatuses } from './admin-options'
import { resolveProtectedRole } from './protected-role'

/**
 * The token under which the platform administration holds the guarded platform user repository.
 *
 * Layer: configuration.
 */
export const BYMAX_AUTH_ADMIN_PLATFORM_USERS = Symbol('BYMAX_AUTH_ADMIN_PLATFORM_USERS')

/** Injection token of the resolved platform status names. */
export const BYMAX_AUTH_ADMIN_PLATFORM_STATUSES = Symbol('BYMAX_AUTH_ADMIN_PLATFORM_STATUSES')

/** Injection token of the resolved platform protected role; `undefined` when the platform plane is off. */
export const BYMAX_AUTH_ADMIN_PLATFORM_PROTECTED_ROLE = Symbol(
  'BYMAX_AUTH_ADMIN_PLATFORM_PROTECTED_ROLE'
)

/** What `platform` takes on `BymaxAuthAdminModule`'s options. */
export interface BymaxAuthAdminPlatformOptions {
  /** The status names of platform administrators. Defaults to `'active'` and `'suspended'`. */
  statuses?: Partial<AdminStatuses>
  /**
   * The platform role whose last non-blocked holder cannot be suspended, demoted or removed. It must be a key of
   * `roles.platformHierarchy`. Defaults to the role that includes every other; the module fails at boot when
   * the platform plane is enabled, none does and none is given.
   */
  protectedRole?: string
}

/** The keys `platform` may hold. */
const PLATFORM_KEYS: readonly string[] = ['statuses', 'protectedRole']

/**
 * Checks the `platform` option.
 *
 * @param given - What the host passed or a factory returned; `undefined` means none.
 * @returns The option, or an empty one.
 * @throws Error naming the key when `given` is not an object or holds a key other than `statuses` and
 * `protectedRole`. Only key names reach the message.
 */
export function readPlatformOptions(given: unknown): BymaxAuthAdminPlatformOptions {
  if (given === undefined) return {}
  assertKnownKeys(
    given,
    PLATFORM_KEYS,
    'BymaxAuthAdminModule: platform must be an object with the optional keys `statuses` and `protectedRole`.',
    (key) =>
      `BymaxAuthAdminModule: platform has an unknown key '${key}'; it may hold only \`statuses\` and \`protectedRole\`.`
  )
  return given
}

/**
 * Resolves the platform protected role.
 *
 * @param given - The role the host names, if any.
 * @param auth - The authentication module's resolved options.
 * @returns The role, or `undefined` when the platform plane is disabled or has no hierarchy: there is nothing
 *   to protect and a host that never enabled it must still boot.
 * @throws Error when the plane is enabled and the role is not a role of `roles.platformHierarchy`, or none
 *   includes every other and none was given.
 */
export function resolvePlatformProtectedRole(
  given: string | undefined,
  auth: Pick<ResolvedOptions, 'platform' | 'roles'>
): string | undefined {
  const hierarchy = auth.roles.platformHierarchy
  if (!auth.platform.enabled || hierarchy === undefined) return undefined
  return resolveProtectedRole(given, hierarchy, 'roles.platformHierarchy', 'platform.protectedRole')
}
