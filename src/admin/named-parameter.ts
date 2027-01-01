/**
 * Reads one parameter an admin operation names.
 *
 * Layer: validation.
 *
 * A parameter is either honoured or refused, never silently dropped: an own data property is the
 * value the caller gave, an own accessor or a value found only on the prototype chain is refused, and
 * a missing name (or an own `undefined`) is absent. The getter of an accessor never runs.
 */
import { invalid } from './account-admin-input'

/**
 * Reads an own data property of `source`.
 *
 * @param source - The caller's object.
 * @param key - The parameter name.
 * @returns The value, or `undefined` when `source` has no such property.
 * @throws {@link AuthException} `auth.validation` when `key` is an own accessor or is inherited.
 */
export function namedParameter(source: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(source, key)
  if (descriptor === undefined) {
    // `in` walks the prototype chain without invoking a getter found there.
    if (key in source) throw invalid()
    return undefined
  }
  if (!('value' in descriptor)) throw invalid()
  return descriptor.value
}
