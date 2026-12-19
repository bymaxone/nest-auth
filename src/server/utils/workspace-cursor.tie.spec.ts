/**
 * @fileoverview Tests for the cursor of a read whose order ends in a third key (the cross-tenant
 * audit read): the bytes it writes, every input it reads as none, and what encoding refuses.
 *
 * @layer Test
 */

import {
  WORKSPACE_CURSOR_MAX_LENGTH,
  decodeWorkspaceTieCursor,
  encodeWorkspaceCursor,
  encodeWorkspaceTieCursor,
  workspacePositionOf,
  workspaceQueryKey
} from './workspace-cursor'

const AT = new Date('2026-11-13T12:00:00.000Z')
let POSITION: string
let QUERY: string

beforeAll(() => {
  POSITION = workspacePositionOf(AT, 'e1')
  QUERY = workspaceQueryKey('listAllAudit')
})

function bytes(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

describe('encodeWorkspaceTieCursor and decodeWorkspaceTieCursor', () => {
  // Scenario: a triple issued for a query and read back for it. Expected: the position and the tie.
  it('round-trips the position and the tie-break for the query that issued it', () => {
    const cursor = encodeWorkspaceTieCursor(QUERY, POSITION, 't2')

    expect(decodeWorkspaceTieCursor(cursor, QUERY)).toEqual({ position: POSITION, tie: 't2' })
  })

  // Scenario: an independent encoder on the same input. Expected: identical bytes, a JSON triple.
  it('writes the JSON triple of the query, the position and the tie-break', () => {
    expect(encodeWorkspaceTieCursor(QUERY, POSITION, 't2')).toBe(bytes([QUERY, POSITION, 't2']))
  })

  // Scenario: a tie-break of 1 and of 128 code points, and one an emoji at a time. Expected: read back.
  it.each(['t', 'x'.repeat(128), '😀'.repeat(128), 'a"b'])('reads back the tie-break %#', (tie) => {
    expect(decodeWorkspaceTieCursor(encodeWorkspaceTieCursor(QUERY, POSITION, tie), QUERY)).toEqual(
      {
        position: POSITION,
        tie
      }
    )
  })

  // Scenario: anything but this query's own triple. Expected: none, so the read restarts.
  it.each([
    ['nothing', () => undefined],
    ['a number', () => 7],
    ['an empty string', () => ''],
    ['text that is not a cursor', () => '!!!'],
    [
      'a cursor of the pair format, with no tie-break',
      () => encodeWorkspaceCursor(QUERY, POSITION)
    ],
    ['a pair whose tie-break reads as the text undefined', () => bytes([QUERY, POSITION])],
    [
      'a triple issued for another query',
      () => encodeWorkspaceTieCursor(workspaceQueryKey('listTenantAudit', 't1'), POSITION, 't2')
    ],
    ['a quadruple', () => bytes([QUERY, POSITION, 't2', 'x'])],
    ['a tie-break that is a number', () => bytes([QUERY, POSITION, 2])],
    ['a tie-break that is null', () => bytes([QUERY, POSITION, null])],
    ['an empty tie-break', () => bytes([QUERY, POSITION, ''])],
    ['a tie-break of 129 code points', () => bytes([QUERY, POSITION, 'x'.repeat(129)])],
    ['a tie-break with a NUL', () => bytes([QUERY, POSITION, 'a\u0000b'])],
    ['a tie-break with an unpaired surrogate', () => bytes([QUERY, POSITION, 'a\uD800'])],
    ['a position that is not an instant', () => bytes([QUERY, 'whatever', 't2'])],
    ['a position with no id', () => bytes([QUERY, workspacePositionOf(AT, ''), 't2'])],
    [
      'the same triple spelled with whitespace',
      () => Buffer.from(JSON.stringify([QUERY, POSITION, 't2'], null, 1)).toString('base64url')
    ],
    ['a cursor over the maximum', () => 'a'.repeat(WORKSPACE_CURSOR_MAX_LENGTH + 1)]
  ])('reads %s as none', (_label, cursor) => {
    expect(decodeWorkspaceTieCursor(cursor(), QUERY)).toBeUndefined()
  })

  // Scenario: a pair cursor offered to the triple reader, and the triple's own cursor. Expected: the
  // pair reads as none and the triple as itself.
  it('is a different shape from the pair cursor', () => {
    const triple = encodeWorkspaceTieCursor(QUERY, POSITION, 't2')

    expect(decodeWorkspaceTieCursor(encodeWorkspaceCursor(QUERY, POSITION), QUERY)).toBeUndefined()
    expect(decodeWorkspaceTieCursor(triple, QUERY)).toBeDefined()
  })
})

describe('what encodeWorkspaceTieCursor refuses', () => {
  // Scenario: a tie-break the decoder would read as none. Expected: a RangeError at issue time, so a
  // client following nextCursor is never sent back to the first page by a cursor the library wrote.
  it.each([
    ['an empty tie-break', '', /tie-break is empty/],
    ['a tie-break of 129 code points', 'x'.repeat(129), /tie-break is 129 code points, over 128/],
    ['a NUL in the tie-break', 'a\u0000b', /control character or an unpaired surrogate/],
    ['a lone surrogate in the tie-break', 'a\uD800', /control character or an unpaired surrogate/]
  ])('refuses %s', (_label, tie, message) => {
    expect(() => encodeWorkspaceTieCursor(QUERY, POSITION, tie)).toThrow(RangeError)
    expect(() => encodeWorkspaceTieCursor(QUERY, POSITION, tie)).toThrow(message)
  })

  // Scenario: a position the decoder reads as none. Expected: refused, naming why.
  it('refuses a position that is not readable, before it looks at the tie-break', () => {
    expect(() => encodeWorkspaceTieCursor(QUERY, 'whatever', '')).toThrow(
      /not a canonical instant followed by an id/
    )
  })

  // Scenario: a key so long the cursor passes the maximum. Expected: a RangeError that says so.
  it('refuses a cursor over the maximum length', () => {
    const key = workspaceQueryKey('x'.repeat(WORKSPACE_CURSOR_MAX_LENGTH))

    expect(() => encodeWorkspaceTieCursor(key, POSITION, 't2')).toThrow(
      new RegExp(`over the ${WORKSPACE_CURSOR_MAX_LENGTH} maximum`)
    )
  })
})

describe('the length at which a triple cursor is too long, and the message of a refusal', () => {
  const OVERHEAD = JSON.stringify(['', POSITION_FOR_LENGTH(), 't2']).length

  function POSITION_FOR_LENGTH(): string {
    return workspacePositionOf(AT, 'e1')
  }

  /** A query that makes the triple cursor exactly `length` base64url characters (3 bytes to 4). */
  function queryForCursorOf(length: number): string {
    return 'a'.repeat((length * 3) / 4 - OVERHEAD)
  }

  // Scenario: a cursor of exactly the maximum length. Expected: issued and read back, since the page
  // query accepts exactly the maximum and only a longer one is refused.
  it('issues and reads back a cursor of exactly the maximum length', () => {
    const query = queryForCursorOf(WORKSPACE_CURSOR_MAX_LENGTH)

    const cursor = encodeWorkspaceTieCursor(query, POSITION_FOR_LENGTH(), 't2')

    expect(cursor.length).toBe(WORKSPACE_CURSOR_MAX_LENGTH)
    expect(decodeWorkspaceTieCursor(cursor, query)).toEqual({
      position: POSITION_FOR_LENGTH(),
      tie: 't2'
    })
  })

  // Scenario: the next cursor length that exists, written by hand as a valid triple. Expected: read
  // as none, because the decoder bounds the length itself and not only through what it can re-encode.
  it('reads a well-formed cursor one step over the maximum as the first page', () => {
    const query = `${queryForCursorOf(WORKSPACE_CURSOR_MAX_LENGTH)}a`
    const cursor = bytes([query, POSITION_FOR_LENGTH(), 't2'])

    expect(cursor.length).toBeGreaterThan(WORKSPACE_CURSOR_MAX_LENGTH)
    expect(decodeWorkspaceTieCursor(cursor, query)).toBeUndefined()
  })

  // Scenario: an unreadable tie-break. Expected: the whole message, the cause and then why the
  // cursor could never be followed.
  it('says why a tie-break is refused and that the cursor could never be followed', () => {
    let message = ''
    try {
      encodeWorkspaceTieCursor(QUERY, POSITION, '')
    } catch (error) {
      message = error instanceof RangeError ? error.message : 'not a RangeError'
    }

    expect(message).toBe(
      'workspace cursor position is refused because its tie-break is empty: the decoder reads it ' +
        'as the first page, so the cursor could never be followed'
    )
  })
})
