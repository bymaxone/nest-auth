/**
 * @fileoverview The projection of a store's answer to a count: shape checks, the cut to `topN` and the address handle.
 *
 * @layer Test
 */

import { hmacSha256 } from '@bymax-one/nest-auth'

import { projectIpCounts, projectReasonCounts } from './auth-events-admin-count-rows'
import { KEY } from './auth-events-admin.rig.spec'

const ROW = { ip: '198.51.100.7', count: 3, distinctUsers: 2 }
const REASON = { type: 'login_failed', reason: 'invalid_credentials', count: 4 }

/** A row whose `count` getter throws the host's own error. */
function throwing(row: Record<string, unknown>): Record<string, unknown> {
  return Object.defineProperty(row, 'count', {
    get: (): number => {
      throw new Error('boom')
    },
    enumerable: true
  })
}

/** The error a call throws. */
function caught(call: () => unknown): unknown {
  try {
    call()
  } catch (error) {
    return error
  }
  throw new Error('expected the call to throw')
}

describe('projectReasonCounts', () => {
  it('copies type, reason and count, and keeps a null reason null', () => {
    expect(projectReasonCounts([REASON, { type: 'login', reason: null, count: 1 }])).toEqual([
      REASON,
      { type: 'login', reason: null, count: 1 }
    ])
  })

  it.each([
    ['an answer that is not a list', {}],
    ['a row that is not an object', [1]],
    ['a row that is an array', [[]]],
    ['a row that is null', [null]],
    ['a row that is an array with the fields of a row', [Object.assign([], REASON)]],
    ['a row that is a function with the fields of a row', [Object.assign(() => undefined, REASON)]],
    ['a type outside the vocabulary', [{ ...REASON, type: 'nope' }]],
    ['a reason that is not text or null', [{ ...REASON, reason: 3 }]],
    ['a missing reason', [{ type: 'login_failed', count: 1 }]],
    ['a negative count', [{ ...REASON, count: -1 }]],
    ['a fractional count', [{ ...REASON, count: 1.5 }]],
    ['a count that is not a number', [{ ...REASON, count: '1' }]],
    ['a type and reason that repeat', [REASON, REASON]],
    ['a reason outside the vocabulary of its type', [{ ...REASON, reason: '198.51.100.7' }]],
    [
      'a reason on a type that has none',
      [{ type: 'login', reason: 'invalid_credentials', count: 1 }]
    ],
    ['a hole in the list', new Array(3)],
    ['a row whose getter throws', [throwing({ ...REASON })]]
  ])('refuses %s with 503', (_name, answer) => {
    expect(() => projectReasonCounts(answer)).toThrow(
      expect.objectContaining({ status: 503 }) as Error
    )
  })

  it('keeps a count of zero', () => {
    expect(projectReasonCounts([{ ...REASON, count: 0 }])).toEqual([{ ...REASON, count: 0 }])
    expect(
      projectIpCounts([{ ...ROW, count: 0, distinctUsers: 0 }], 5, KEY).items[0]
    ).toMatchObject({ count: 0, distinctAccounts: 0 })
  })

  it('keeps one row for the same type with two different reasons, and for a null and a text reason', () => {
    expect(
      projectReasonCounts([
        REASON,
        { ...REASON, reason: 'locked_out' },
        { ...REASON, reason: null }
      ])
    ).toHaveLength(3)
  })

  it.each([
    ['a row that is null', [null]],
    ['a type outside the vocabulary and no reason', [{ type: 'nope', reason: null, count: 1 }]],
    ['a type outside the vocabulary and a reason', [{ ...REASON, type: 'nope' }]]
  ])('answers %s with a refusal of its own, not a failure read from it', (_name, answer) => {
    expect(caught(() => projectReasonCounts(answer))).toMatchObject({
      status: 503,
      cause: undefined
    })
  })
})

describe('projectIpCounts', () => {
  it('projects an address to its network and its handle, and never returns the address', () => {
    const [item] = projectIpCounts([ROW], 10, KEY).items
    expect(item).toEqual({
      ipMasked: '198.51.100.x',
      ipHandle: hmacSha256('auth-event-ip:198.51.100.7', KEY),
      count: 3,
      distinctAccounts: 2
    })
    expect(JSON.stringify(projectIpCounts([ROW], 10, KEY))).not.toContain('198.51.100.7')
  })

  it('keeps two addresses that mask alike as two rows with two handles', () => {
    const { items } = projectIpCounts([ROW, { ...ROW, ip: '198.51.100.8' }], 10, KEY)
    expect(items.map((i) => i.ipMasked)).toEqual(['198.51.100.x', '198.51.100.x'])
    expect(new Set(items.map((i) => i.ipHandle)).size).toBe(2)
  })

  it('keeps the form of a store that holds the network, and answers unknown for an address that is none', () => {
    const { items } = projectIpCounts(
      [
        { ...ROW, ip: '203.0.113.x' },
        { ...ROW, ip: 'unknown' }
      ],
      10,
      KEY
    )
    expect(items.map((i) => i.ipMasked)).toEqual(['203.0.113.x', 'unknown'])
  })

  it('cuts the answer to topN and says it is not complete when the store held more', () => {
    const rows = [1, 2, 3].map((n) => ({ ...ROW, ip: `198.51.100.${n}` }))
    const cut = projectIpCounts(rows, 2, KEY)
    expect(cut.items).toHaveLength(2)
    expect(cut.isComplete).toBe(false)
    expect(projectIpCounts(rows.slice(0, 2), 2, KEY).isComplete).toBe(true)
    expect(projectIpCounts([], 2, KEY)).toEqual({ items: [], isComplete: true })
  })

  it('reads only the first topN + 1 rows of a store that ignored topN, and says the list is cut', () => {
    const rows = [1, 2, 3].map((n) => ({ ...ROW, ip: `198.51.100.${n}` }))
    const answer = [...rows, null, { ...ROW, ip: 7 }]
    const cut = projectIpCounts(answer, 2, KEY)
    expect(cut.items).toHaveLength(2)
    expect(cut.isComplete).toBe(false)
    expect(() => projectIpCounts(answer, 3, KEY)).toThrow(
      expect.objectContaining({ status: 503 }) as Error
    )
  })

  it('answers a malformed row with one refusal that has no cause, not a refusal wrapped in another', () => {
    const error = caught(() => projectIpCounts([{ ...ROW, ip: 7 }], 5, KEY))
    expect(error).toMatchObject({ status: 503 })
    expect((error as Error).cause).toBeUndefined()
  })

  it('answers 503 with the host error as the cause when a getter throws', () => {
    expect(() => projectIpCounts([throwing({ ...ROW })], 5, KEY)).toThrow(
      expect.objectContaining({
        status: 503,
        cause: expect.objectContaining({ message: 'boom' }) as Error
      }) as Error
    )
  })

  it('keeps the order the store answered', () => {
    const rows = [1, 2].map((n) => ({ ...ROW, ip: `198.51.100.${n}`, count: n }))
    expect(projectIpCounts(rows, 5, KEY).items.map((i) => i.count)).toEqual([1, 2])
  })

  it.each([
    ['an answer that is not a list', null],
    ['an address that is not text', [{ ...ROW, ip: 7 }]],
    ['a count that is not whole', [{ ...ROW, count: 0.5 }]],
    ['distinctUsers that is missing', [{ ip: 'a', count: 1 }]],
    ['an address that repeats', [ROW, ROW]],
    ['a hole in the list', new Array(3)],
    ['a row whose getter throws', [throwing({ ...ROW })]],
    ['a row that is null', [null]],
    ['a row that is an array with the fields of a row', [Object.assign([], ROW)]],
    ['a row that is a function with the fields of a row', [Object.assign(() => undefined, ROW)]]
  ])('refuses %s with 503', (_name, answer) => {
    expect(() => projectIpCounts(answer, 5, KEY)).toThrow(
      expect.objectContaining({ status: 503 }) as Error
    )
  })
})
