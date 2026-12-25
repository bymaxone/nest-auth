/**
 * @fileoverview What `BymaxAuthAdminModule.forRoot` resolves from its options, and the check that ties
 * the configured statuses to the sign-in gate.
 *
 * @layer Admin
 */

/** The status names the administrative surface reads and writes. */
export interface AdminStatuses {
  /** The status of an account in good standing. Defaults to `'active'`. */
  active: string
  /** The status a suspension writes. Defaults to `'suspended'`; it must be one of `blockedStatuses` once a directory is bound. */
  suspended: string
}

/** Injection token of the resolved {@link AdminStatuses}. It is not exported from the subpath. */
export const BYMAX_AUTH_ADMIN_STATUSES = Symbol('BYMAX_AUTH_ADMIN_STATUSES')

/** Injection token of the user directory repository as the account service reads it, behind the guard. Not exported. */
export const BYMAX_AUTH_ADMIN_DIRECTORY = Symbol('BYMAX_AUTH_ADMIN_DIRECTORY')

/** Injection token for the host's user repository read through the guard, under which the admin services read it. */
export const BYMAX_AUTH_ADMIN_USERS = Symbol('BYMAX_AUTH_ADMIN_USERS')

/** The default {@link AdminStatuses}. */
export const DEFAULT_ADMIN_STATUSES: Readonly<AdminStatuses> = Object.freeze({
  active: 'active',
  suspended: 'suspended'
})

/** The keys `statuses` may hold. */
const STATUS_KEYS: readonly string[] = ['active', 'suspended']

/**
 * Refuses a value that is not an object, or that has an own key outside `allowed`. Only the key name reaches the
 * message, never a value.
 *
 * @param given - What the host passed or a factory returned.
 * @param allowed - The keys the object may hold.
 * @param notObject - The message when `given` is not an object, or is an array.
 * @param unknownKey - The message for an unknown key, given the key.
 * @throws Error with `notObject` or `unknownKey`'s text.
 */
export function assertKnownKeys(
  given: unknown,
  allowed: readonly string[],
  notObject: string,
  unknownKey: (key: string) => string
): asserts given is Record<string, unknown> {
  if (typeof given !== 'object' || given === null || Array.isArray(given)) {
    throw new Error(notObject)
  }
  for (const key of Object.keys(given)) {
    if (!allowed.includes(key)) {
      throw new Error(unknownKey(key))
    }
  }
}

/**
 * Fills the statuses a host left out with the defaults.
 *
 * @param given - What the host passed.
 * @param label - The option's name in an error message; `'platform.statuses'` for the platform plane.
 * @returns Both statuses, trimmed.
 * @throws Error naming the option when `given` is not an object or holds a key other than `active` and
 * `suspended`, or when a given status is blank or longer than 64 characters.
 */
export function resolveAdminStatuses(
  given: Partial<AdminStatuses> | undefined,
  label = 'statuses'
): AdminStatuses {
  if (given !== undefined) {
    assertKnownKeys(
      given,
      STATUS_KEYS,
      `BymaxAuthAdminModule: ${label} must be an object with the optional keys \`active\` and \`suspended\`.`,
      (key) =>
        `BymaxAuthAdminModule: ${label} has an unknown key '${key}'; it may hold only \`active\` and \`suspended\`.`
    )
  }
  const own = given ?? {}
  return {
    // Read by property access, so a getter on a prototype counts; a key present with `undefined` is refused.
    active: cleanStatus(
      label,
      'active',
      'active' in own ? own.active : DEFAULT_ADMIN_STATUSES.active
    ),
    suspended: cleanStatus(
      label,
      'suspended',
      'suspended' in own ? own.suspended : DEFAULT_ADMIN_STATUSES.suspended
    )
  }
}

/** One status, trimmed, or the boot error that names its option. */
function cleanStatus(label: string, name: string, value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > 64) {
    throw new Error(
      `BymaxAuthAdminModule: ${label}.${name} must be a non-blank string of at most 64 characters.`
    )
  }
  return value.trim()
}

/**
 * Refuses a suspended status that the sign-in gate does not block: a suspension that leaves the account
 * able to sign in is not a suspension.
 *
 * @param statuses - The resolved statuses.
 * @param blockedStatuses - `blockedStatuses` of the authentication module, as resolved.
 * @param label - The option's name in the message; `'platform.statuses'` for the platform plane.
 * @throws Error naming both options when `statuses.suspended` is not in `blockedStatuses`, compared case-insensitively.
 */
export function assertSuspendedIsBlocked(
  statuses: AdminStatuses,
  blockedStatuses: readonly string[],
  label = 'statuses'
): void {
  const wanted = statuses.suspended.toLowerCase()
  if (blockedStatuses.some((blocked) => blocked.toLowerCase() === wanted)) return
  throw new Error(
    `BymaxAuthAdminModule: ${label}.suspended ('${statuses.suspended}') is not in blockedStatuses, ` +
      'so a suspended account could still sign in. Add it to blockedStatuses or choose another suspended status.'
  )
}

/**
 * Refuses an active status that the sign-in gate blocks: an account stored with it could never sign in.
 *
 * @param statuses - The resolved statuses.
 * @param blockedStatuses - `blockedStatuses` of the authentication module, as resolved.
 * @param label - The option's name in the message; `'platform.statuses'` for the platform plane.
 * @throws Error naming both options when `statuses.active` is in `blockedStatuses`, compared case-insensitively.
 */
export function assertActiveIsNotBlocked(
  statuses: AdminStatuses,
  blockedStatuses: readonly string[],
  label = 'statuses'
): void {
  const given = statuses.active.toLowerCase()
  if (!blockedStatuses.some((blocked) => blocked.toLowerCase() === given)) return
  throw new Error(
    `BymaxAuthAdminModule: ${label}.active ('${statuses.active}') is in blockedStatuses, ` +
      'so an account created with it could never sign in. Remove it from blockedStatuses or choose another active status.'
  )
}
