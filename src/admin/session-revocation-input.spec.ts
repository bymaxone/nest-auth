/**
 * @fileoverview Fixes at the type level that a call naming one session to end names exactly one of
 * `sessionId` and `sessionHash`: a call with neither, or with both, stops compiling.
 *
 * @layer Test
 */

import type { SessionRevocationInput } from './account-admin.types'

/** `true` when a value of type `T` is accepted where a session is named. */
type Accepts<T> = [T] extends [SessionRevocationInput] ? true : false

/** Fails to compile unless `T` is `true`. */
type Expect<T extends true> = T

/** Fails to compile unless `T` is `false`. */
type ExpectFalse<T extends false> = T

/** What a caller may and may not write; each entry stops compiling when the input type drifts. */
export type OneSessionOnly = [
  Expect<Accepts<{ sessionId: string }>>,
  Expect<Accepts<{ sessionHash: string }>>,
  // The published signature took `{ sessionHash: unknown }`: an untyped body still compiles.
  Expect<Accepts<{ sessionHash: unknown }>>,
  Expect<Accepts<{ sessionId: unknown }>>,
  ExpectFalse<Accepts<Record<string, never>>>,
  ExpectFalse<Accepts<{ sessionId: string; sessionHash: string }>>,
  ExpectFalse<Accepts<{ sessionId: unknown; sessionHash: unknown }>>,
  ExpectFalse<Accepts<{ sessionId?: string; sessionHash?: string }>>
]

describe('the input that names one session to end', () => {
  // Scenario: the assertions above compiled. Expected: one key is accepted, none or both are not.
  it('accepts exactly one of the two keys', () => {
    const compiled: OneSessionOnly extends readonly boolean[] ? true : false = true
    expect(compiled).toBe(true)
  })
})
