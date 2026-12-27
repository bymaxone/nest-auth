/**
 * @fileoverview A stand-in that carries only the members a test reads.
 *
 * @layer Test
 */

/**
 * A `T` made of the members given, for a collaborator whose other members the code under test never
 * touches. The one assertion lives here, from a `Partial<T>`, so a spec states its fake without
 * asserting through `unknown`.
 *
 * @param members - What the test reads from the stand-in.
 * @returns The members, typed as `T`.
 */
export function stubOf<T extends object>(members: Partial<T>): T {
  return members as T
}
