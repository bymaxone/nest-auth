/**
 * @fileoverview The text rules every identifier of the library shares: how long a tenant id or a
 * subject may be, and which characters none may hold. One definition, so the guards that admit an
 * identifier and the codecs that carry it cannot drift apart.
 * @layer Utility
 */

import { NO_CONTROL_CHARACTERS } from '../dto/no-control-characters'

/**
 * The longest tenant id or subject (`sub`) the guards admit, in UTF-16 code units, the unit of
 * `String.prototype.length`.
 *
 * The workspace cursor codec is sized from it: a tenant or a member the guards admit is a cursor part
 * the codec must be able to carry.
 */
export const MAX_IDENTIFIER_LENGTH = 256

/**
 * Whether a text holds a C0 or C1 control character or DEL, none of which may appear in an id.
 *
 * It reads the DTO rule {@link NO_CONTROL_CHARACTERS}, so the request fields and the ids the
 * guards admit refuse one set of characters. That rule also requires a character, so an empty text
 * is answered here and is not read as holding a control character.
 *
 * @param text - The text.
 * @returns `true` when the text holds one.
 */
export function hasControlCharacter(text: string): boolean {
  return text !== '' && !NO_CONTROL_CHARACTERS.test(text)
}
