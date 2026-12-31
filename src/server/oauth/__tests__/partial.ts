/**
 * A typed stand-in for a collaborator, for specs that read only some of its members.
 *
 * @layer Test
 */

/**
 * The value a spec hands to code that expects `T`, built from the members the code under test reads.
 * Every other member is absent at run time, so a read of one fails loudly instead of answering.
 *
 * @param members - The members the spec provides, each checked against its type in `T`.
 * @returns The same object, typed as `T`.
 */
export function partial<T extends object>(members: Partial<T>): T {
  return members as T
}
