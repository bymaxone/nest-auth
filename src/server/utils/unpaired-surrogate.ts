/**
 * @fileoverview The one definition of a string that has no UTF-8 form.
 * @layer Utility
 */

/**
 * A UTF-16 code unit that is half of a surrogate pair with no other half. With the `u` flag a pair
 * is one code point and does not match, so only an unpaired one does.
 */
const UNPAIRED_SURROGATE = /\p{Surrogate}/u

/**
 * Whether a string holds an unpaired surrogate.
 *
 * UTF-8 has no encoding for one, so `Buffer.from` and `Buffer.byteLength` give it the three bytes of
 * U+FFFD and a hash of it equals the hash of that character. An identifier that feeds a hash or a Redis
 * key must be refused here, or two different identifiers share one key.
 *
 * @param value - The string to test.
 * @returns `true` when the string has an unpaired surrogate.
 */
export function hasUnpairedSurrogate(value: string): boolean {
  return UNPAIRED_SURROGATE.test(value)
}
