/**
 * @fileoverview Overlay of one option group on its defaults.
 *
 * @layer Config
 */

/**
 * The group the host supplied over its defaults, key by key.
 *
 * @param defaults - The group's defaults, which carry every key.
 * @param user - The group as the host supplied it, if any.
 * @returns A new object holding the defaults with each key the host set laid over them.
 */
export function overDefaults<T extends object>(
  defaults: Required<T>,
  user: T | undefined
): Required<T> {
  return { ...defaults, ...user }
}
