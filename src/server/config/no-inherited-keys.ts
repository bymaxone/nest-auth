/**
 * @fileoverview The resolved options hold only what the host wrote and what the library defaulted, and answer nothing
 * else.
 *
 * Every option an auth decision reads is read by property from the resolved options (`options.sessions`,
 * `options.invitations?.enabled`, `group.maxSessionsResolver`). On an object that inherits from `Object.prototype` an
 * option nobody wrote falls through to that prototype, so a key planted there by a library with a prototype-pollution
 * flaw would switch on a feature or weaken a check from outside the configuration. An object with no prototype answers
 * `undefined` for what it does not hold.
 *
 * @layer Config
 */

import { defineKey } from '../utils/captured-builtins'

/** How deep the groups of the options go: the options, a group, a sub-group and a map inside it. */
const MAX_DEPTH = 4

/** Whether `value` is a plain object: one a literal or a spread made, with the runtime's own root as its prototype. */
function isPlain(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === null || Object.getPrototypeOf(prototype) === null
}

/**
 * Copies the plain objects of a tree into objects with no prototype, keeping each property's descriptor (a key withheld
 * from serialization stays withheld, a getter stays a getter). Arrays, functions, class instances and every other
 * value are kept as they are.
 *
 * @param value - The resolved options, or a group of them.
 * @param depth - How many levels are already copied.
 * @returns The same tree with no prototype to fall through to.
 */
export function withoutInheritedKeys<T>(value: T, depth = 0): T {
  if (depth >= MAX_DEPTH || !isPlain(value)) return value
  const copy: Record<string, unknown> = Object.create(null) as Record<string, unknown>
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if ('value' in descriptor) descriptor.value = withoutInheritedKeys(descriptor.value, depth + 1)
    Object.defineProperty(copy, key, descriptor)
  }
  return copy as T
}

/**
 * Gives an object with no prototype the one property the framework reads from every provider instance.
 *
 * Nest's explorers (the GraphQL scalars explorer among them) look at `instance.constructor` while the application
 * initializes and fail on an instance that has none. The property is own, hidden from key walks and serialization, and
 * fixed. Apply it to the object the container receives: a spread or `Object.assign` copy does not carry it.
 *
 * @param value - The object handed to the container. It is changed, not copied.
 * @returns The same object.
 */
export function withHiddenConstructor<T extends object>(value: T): T {
  // `__proto__: null` is syntax, so the descriptor itself reads nothing from `Object.prototype`.
  return defineKey(value, 'constructor', {
    __proto__: null,
    value: Object,
    writable: false,
    enumerable: false,
    configurable: false
  } as PropertyDescriptor)
}
