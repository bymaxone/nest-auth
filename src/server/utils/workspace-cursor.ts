import { parseJson, stringifyJson } from './captured-builtins'
import { MAX_IDENTIFIER_LENGTH, hasControlCharacter } from './identifier-text'
/**
 * @fileoverview The keyset cursor codec of the workspace lists: the key a cursor is bound to, the
 * position of a row in a list's order, and the opaque cursor that carries both between pages.
 *
 * A repository serving `listForUser`, `listForWorkspace` or `listSoleOwned` pages by a keyset, and
 * the port requires one rule of every cursor it reads: a malformed cursor, or one issued for another
 * query, restarts from the first page and never widens the scope. That rule lives here once, so an
 * adapter does not write its own.
 *
 * @layer Utility
 */

/**
 * The longest cursor, in characters.
 *
 * Sized for the longest cursor a listing can issue from the ids the library admits: a tenant and a
 * member of up to {@link MAX_IDENTIFIER_LENGTH} UTF-16 code units each (what the token guards admit,
 * and with no control character, which they refuse), a row id of up to
 * {@link WORKSPACE_CURSOR_PART_MAX_LENGTH} code points, whatever non-control characters they hold
 * (JSON escapes a quote twice, which is the costliest of them), and an owner role of up to
 * {@link WORKSPACE_OWNER_ROLE_MAX_LENGTH} code points. The costliest cursor is `listSoleOwned`'s, at
 * 3330 characters; the audit reads reach 2464, and a tie-break cursor 1094. The HTTP page query and
 * the decoder both use this value, so a cursor the library issues is always one it accepts.
 */
export const WORKSPACE_CURSOR_MAX_LENGTH = 4096

/**
 * The longest id, tenant or key part a cursor is sized for, in code points: the unit every request
 * bound of the library counts in, so an emoji is one.
 */
export const WORKSPACE_CURSOR_PART_MAX_LENGTH = 128

/**
 * The longest tenant id a cursor carries, in code points: what the token guards admit, which counts
 * UTF-16 code units, so a code point never counts for more here than there. A tenant is the tie-break
 * of a read that crosses tenants and a part of the key of every other read.
 */
export const WORKSPACE_CURSOR_TENANT_MAX_LENGTH = MAX_IDENTIFIER_LENGTH

/**
 * The longest owner role name, in code points; the role is part of the key of `listSoleOwned`.
 *
 * The bound is what keeps that cursor under {@link WORKSPACE_CURSOR_MAX_LENGTH} whatever characters the
 * role holds. It needs no charset: the costliest role, 32 quote characters or 32 emoji, gives 3330
 * characters beside a tenant and a member of 256 code units and a row id of 128 well-formed code
 * points.
 */
export const WORKSPACE_OWNER_ROLE_MAX_LENGTH = 32

/** The length of the canonical instant a position starts with, `2026-11-13T12:00:00.000Z`. */
const INSTANT_LENGTH = 24

/** A high surrogate without its low one, or a low one without its high: no UTF-8 form. */
const UNPAIRED_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/

/**
 * Whether a name may be the owner role: 1 to {@link WORKSPACE_OWNER_ROLE_MAX_LENGTH} code points of
 * well-formed text with no control character, the rule an id follows. The role is part of the key a
 * `listSoleOwned` cursor is bound to, so its length is what keeps that cursor within
 * {@link WORKSPACE_CURSOR_MAX_LENGTH}; its characters are free.
 *
 * @param role - The name.
 * @returns `true` when the name is acceptable.
 */
export function isWorkspaceOwnerRole(role: string): boolean {
  const length = Array.from(role).length
  return (
    length >= 1 &&
    length <= WORKSPACE_OWNER_ROLE_MAX_LENGTH &&
    !hasControlCharacter(role) &&
    !UNPAIRED_SURROGATE.test(role)
  )
}

/**
 * The key of a value scoped by tenant and further parts, and the key a cursor is bound to.
 *
 * It is `JSON.stringify` of the parts, byte for byte, so `('a:b', 'c')` and `('a', 'b:c')` stay two
 * keys whatever characters a part holds, and the key is also fit for anything else that must be
 * unambiguous: a lock name, a map key. A cursor is valid "for the same tenant and member" only as
 * far as the key it is bound to tells two scopes apart.
 *
 * @param parts - The query's name, then the parts that scope it, the tenant first.
 * @returns The unambiguous key.
 */
export function workspaceQueryKey(...parts: readonly string[]): string {
  return stringifyJson(parts)
}

/**
 * A row's position in a keyset order: its creation instant, then its id. The instant is an ISO
 * string of exactly 24 characters, so comparing the joined string orders by instant first and by id
 * among rows created in the same millisecond.
 *
 * @param at - The row's creation instant.
 * @param id - The id that breaks ties.
 * @returns The position.
 * @throws {RangeError} For an invalid date.
 */
export function workspacePositionOf(at: Date, id: string): string {
  return at.toISOString() + id
}

/**
 * Splits a position back into its instant and its id, for a store that compares them as a pair.
 *
 * @param position - A position from {@link decodeWorkspaceCursor}.
 * @returns The instant and the id, or `undefined` when the first 24 characters are not an instant
 *   in the canonical ISO form.
 */
export function readWorkspacePosition(position: string): { at: Date; id: string } | undefined {
  const instant = position.slice(0, INSTANT_LENGTH)
  const at = new Date(instant)
  if (Number.isNaN(at.getTime()) || at.toISOString() !== instant) return undefined
  return { at, id: position.slice(INSTANT_LENGTH) }
}

/**
 * Describes what in a cursor's key is too long, so the error that refuses it says where to look.
 *
 * @param query - The key the cursor is bound to.
 * @param position - The position it carries.
 * @returns The first key part over the longest bound of any part, or the sizes of the key and the position.
 */
function describeOverflow(query: string, position: string): string {
  const part = keyParts(query).find(({ length }) => length > WORKSPACE_CURSOR_TENANT_MAX_LENGTH)
  if (part !== undefined) {
    return `query key part ${part.index} is ${part.length} code points, over ${WORKSPACE_CURSOR_TENANT_MAX_LENGTH}`
  }
  return `the query key is ${query.length} characters and the position ${position.length}`
}

/**
 * Says what is wrong with a position the decoder would read as none.
 *
 * A position is the canonical instant of {@link workspacePositionOf} followed by an id of 1 to
 * {@link WORKSPACE_CURSOR_PART_MAX_LENGTH} code points with no control character and no unpaired
 * surrogate. A position outside that is never one a listing issued, and an adapter binds it as a
 * query value and may log it.
 *
 * @param position - The position.
 * @returns The reason, or `undefined` for a readable position.
 */
function whyUnreadable(position: string): string | undefined {
  if (readWorkspacePosition(position) === undefined) {
    return 'it is not a canonical instant followed by an id'
  }
  const id = position.slice(INSTANT_LENGTH)
  if (id === '') return 'its id is empty'
  const length = Array.from(id).length
  if (length > WORKSPACE_CURSOR_PART_MAX_LENGTH) {
    return `position id is ${length} code points, over ${WORKSPACE_CURSOR_PART_MAX_LENGTH}`
  }
  if (hasControlCharacter(id) || UNPAIRED_SURROGATE.test(id)) {
    return 'its id holds a control character or an unpaired surrogate'
  }
  return undefined
}

/**
 * Why a tie-break part cannot be read back, or `undefined` for a readable one: 1 to
 * {@link WORKSPACE_CURSOR_TENANT_MAX_LENGTH} code points of well-formed text with no control character.
 *
 * @param tie - The part.
 * @returns The reason, or `undefined`.
 */
function whyTieUnreadable(tie: string): string | undefined {
  if (tie === '') return 'its tie-break is empty'
  const length = Array.from(tie).length
  if (length > WORKSPACE_CURSOR_TENANT_MAX_LENGTH) {
    return `tie-break is ${length} code points, over ${WORKSPACE_CURSOR_TENANT_MAX_LENGTH}`
  }
  if (hasControlCharacter(tie) || UNPAIRED_SURROGATE.test(tie)) {
    return 'its tie-break holds a control character or an unpaired surrogate'
  }
  return undefined
}

/**
 * The parts of a key built by {@link workspaceQueryKey}, with their lengths, or none for a query
 * that is not such a key.
 *
 * @param query - The key.
 * @returns Each part's 1-based index and length in code points.
 */
function keyParts(query: string): { index: number; length: number }[] {
  try {
    const parsed: unknown = parseJson(query)
    if (!Array.isArray(parsed)) return []
    return parsed.map((part: unknown, index) => ({
      index: index + 1,
      length: typeof part === 'string' ? Array.from(part).length : 0
    }))
  } catch {
    return []
  }
}

/**
 * The opaque cursor for a keyset page: the query it belongs to and the position of the last row
 * returned, as base64url of the JSON of the pair.
 *
 * @param query - The key the cursor is valid for, from {@link workspaceQueryKey}.
 * @param position - The last row's position, from {@link workspacePositionOf}.
 * @returns The cursor.
 * @throws {RangeError} For a position the decoder would read as none, an empty one or one with an
 *   unpaired surrogate, and when the cursor would be longer than {@link WORKSPACE_CURSOR_MAX_LENGTH},
 *   which only a key part over {@link WORKSPACE_CURSOR_TENANT_MAX_LENGTH} code points
 *   can cause: the message names the part. It fails loudly because a cursor the page query would
 *   refuse makes the next page unreachable.
 */
export function encodeWorkspaceCursor(query: string, position: string): string {
  const reason = whyUnreadable(position)
  if (reason !== undefined) {
    throw new RangeError(
      `workspace cursor position is refused because ${reason}: the decoder reads it as the first ` +
        'page, so the cursor could never be followed'
    )
  }
  const cursor = Buffer.from(stringifyJson([query, position])).toString('base64url')
  if (cursor.length > WORKSPACE_CURSOR_MAX_LENGTH) {
    throw new RangeError(
      `workspace cursor is ${cursor.length} characters, over the ${WORKSPACE_CURSOR_MAX_LENGTH} ` +
        `maximum: ${describeOverflow(query, position)}`
    )
  }
  return cursor
}

/**
 * Reads a cursor back for one query. Anything that is not exactly what {@link encodeWorkspaceCursor}
 * writes for this query reads as none, so the page restarts from the first one and never widens the
 * scope: a value that is not a string, one over {@link WORKSPACE_CURSOR_MAX_LENGTH}, another spelling
 * of the same pair (base64url, JSON whitespace or escapes, a byte order mark, bytes that are not
 * UTF-8), anything but a pair of two strings, a pair issued for another query, and a position that
 * is not an instant followed by an id of 1 to {@link WORKSPACE_CURSOR_PART_MAX_LENGTH} code points
 * with no control character and no unpaired surrogate.
 *
 * The cursor is a bookmark, not a signature: a well-formed position another instant names reads as
 * given, and moves within the same scope and nowhere else, because the scope comes from the query
 * the store builds and never from the cursor. The cursor is also readable by the client, so the
 * key holds only what the caller already knows (their own tenant, member and workspace), never a
 * value that must stay on the server. It never throws.
 *
 * @param cursor - The cursor the caller sent, of any type a request can carry.
 * @param query - The key of the query being paged, from {@link workspaceQueryKey}.
 * @returns The position to resume after, or `undefined` for the first page.
 */
export function decodeWorkspaceCursor(cursor: unknown, query: string): string | undefined {
  if (typeof cursor !== 'string' || cursor.length > WORKSPACE_CURSOR_MAX_LENGTH) return undefined
  try {
    const parsed: unknown = parseJson(Buffer.from(cursor, 'base64url').toString('utf8'))
    // No shape guards. A value that does not destructure as a pair throws into the catch; any other
    // shape (a different length, a cursor issued for another query, a position that is not a
    // string) is refused by the readability test or by the byte comparison at the end, which only
    // the encoder's own `[query, position]` can pass. `String` makes the position a string
    // without a branch of its own, and an array or object that spells as a valid one still fails
    // the comparison, because its bytes are not the encoder's.
    const [, raw] = parsed as unknown[]
    const position = String(raw)
    if (whyUnreadable(position) !== undefined) return undefined
    // Only the encoder's own bytes read: whitespace, escapes, a byte order mark, invalid UTF-8 and
    // any other spelling of the same pair re-encode to something else.
    return Buffer.from(stringifyJson([query, position])).toString('base64url') === cursor
      ? position
      : undefined
  } catch {
    return undefined
  }
}

/**
 * The opaque cursor of a keyset order that ends in a third key, for a read whose ids are unique only
 * inside a scope the read crosses: the query, the position of the last row and that row's tie-break
 * (its tenant), as base64url of the JSON of the triple.
 *
 * @param query - The key the cursor is valid for, from {@link workspaceQueryKey}.
 * @param position - The last row's position, from {@link workspacePositionOf}.
 * @param tie - The third key of the last row, 1 to {@link WORKSPACE_CURSOR_TENANT_MAX_LENGTH} code points.
 * @returns The cursor.
 * @throws {RangeError} For a position or tie-break the decoder would read as none, or a cursor over
 *   {@link WORKSPACE_CURSOR_MAX_LENGTH}.
 */
export function encodeWorkspaceTieCursor(query: string, position: string, tie: string): string {
  const reason = whyUnreadable(position) ?? whyTieUnreadable(tie)
  if (reason !== undefined) {
    throw new RangeError(
      `workspace cursor position is refused because ${reason}: the decoder reads it as the first ` +
        'page, so the cursor could never be followed'
    )
  }
  const cursor = Buffer.from(stringifyJson([query, position, tie])).toString('base64url')
  if (cursor.length > WORKSPACE_CURSOR_MAX_LENGTH) {
    throw new RangeError(
      `workspace cursor is ${cursor.length} characters, over the ${WORKSPACE_CURSOR_MAX_LENGTH} maximum`
    )
  }
  return cursor
}

/**
 * Reads a cursor written by {@link encodeWorkspaceTieCursor} back for one query. Anything else reads
 * as none, as {@link decodeWorkspaceCursor} does: a pair cursor, one issued for another query, a
 * tampered or re-spelled one, and a position or tie-break that is not readable. It never throws.
 *
 * @param cursor - The cursor the caller sent, of any type a request can carry.
 * @param query - The key of the query being paged.
 * @returns The position and the tie-break, or `undefined` for the first page.
 */
export function decodeWorkspaceTieCursor(
  cursor: unknown,
  query: string
): { position: string; tie: string } | undefined {
  if (typeof cursor !== 'string' || cursor.length > WORKSPACE_CURSOR_MAX_LENGTH) return undefined
  try {
    const parsed: unknown = parseJson(Buffer.from(cursor, 'base64url').toString('utf8'))
    // `String` turns a missing third part into 'undefined', which the byte comparison below refuses,
    // since only a triple the encoder wrote re-encodes to this cursor.
    const [, rawPosition, rawTie] = parsed as unknown[]
    const position = String(rawPosition)
    const tie = String(rawTie)
    if (whyUnreadable(position) !== undefined || whyTieUnreadable(tie) !== undefined) {
      return undefined
    }
    return Buffer.from(stringifyJson([query, position, tie])).toString('base64url') === cursor
      ? { position, tie }
      : undefined
  } catch {
    return undefined
  }
}
