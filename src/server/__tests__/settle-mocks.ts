/**
 * @fileoverview The brute-force settle mocks the login specs share: a failure that does not
 * cross the threshold, and a right answer that finds the counter under it.
 *
 * @layer Test
 */

/** A fresh pair of settle mocks, each answering "nothing locked". */
export function settleMocks(): { settleFailure: jest.Mock; settleSuccess: jest.Mock } {
  return {
    settleFailure: jest.fn().mockResolvedValue({ crossed: false, locked: false }),
    settleSuccess: jest.fn().mockResolvedValue({ locked: false })
  }
}

/** Gives the settle mocks of `bruteForce` their "nothing locked" answers again. */
export function settleDefaults(bruteForce: ReturnType<typeof settleMocks>): void {
  bruteForce.settleFailure.mockResolvedValue({ crossed: false, locked: false })
  bruteForce.settleSuccess.mockResolvedValue({ locked: false })
}
