/**
 * @fileoverview A collaborator stand-in for a flow that must stop before it touches anything: it
 * records the name of every member called on it and throws a sentinel from the first call.
 *
 * @layer Test
 */

/** The error a call on a {@link tripwire} throws. */
export const TRIPPED = new Error('tripwire called')

/** A stand-in that records what was called on it, and the record. */
export interface Tripwire {
  /** The stand-in to hand to the code under test. */
  readonly stand: object
  /** The names of the members called on it, in order. */
  readonly calls: string[]
}

/**
 * A stand-in whose every member is a function that records its name and throws {@link TRIPPED}.
 *
 * @returns The stand-in and its record.
 */
export function tripwire(): Tripwire {
  const calls: string[] = []
  const stand = new Proxy(
    {},
    {
      get: (_target, name): (() => never) | undefined => {
        if (typeof name === 'symbol' || name === 'then') return undefined
        return (): never => {
          calls.push(name)
          throw TRIPPED
        }
      }
    }
  )
  return { stand, calls }
}
