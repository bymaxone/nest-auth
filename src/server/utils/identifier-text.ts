/**
 * @fileoverview The text rules every identifier of the library shares: how long a tenant id or a
 * subject may be, and which characters none may hold. One definition, so the guards that admit an
 * identifier and the codecs that carry it cannot drift apart.
 * @layer Utility
 */

/**
 * The longest tenant id or subject (`sub`) the guards admit, in UTF-16 code units, the unit of
 * `String.prototype.length`.
 *
 * The workspace cursor codec is sized from it: a tenant or a member the guards admit is a cursor part
 * the codec must be able to carry.
 */
export const MAX_IDENTIFIER_LENGTH = 256

/**
 * Matches one C0 control character (U+0000 to U+001F), DEL (U+007F) or one C1 control character
 * (U+0080 to U+009F): the set that forges a log record or splits a header.
 */
// eslint-disable-next-line no-control-regex -- finding control characters is the whole point
const CONTROL_CHARACTER = /[\u0000-\u001F\u007F-\u009F]/

/**
 * Whether a text holds a C0 or C1 control character or DEL, none of which may appear in an id.
 *
 * @param text - The text.
 * @returns `true` when the text holds one.
 */
export function hasControlCharacter(text: string): boolean {
  return CONTROL_CHARACTER.test(text)
}
