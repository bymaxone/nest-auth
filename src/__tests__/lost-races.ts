/**
 * @fileoverview A port write that loses every race, for the specs of the operations that retry a guarded
 * write a fixed number of times.
 *
 * @layer Test
 */

/** The calls after which {@link lostRaces} fails the test instead of answering again. */
const CALL_BOUND = 10

/**
 * A port write that answers `answer` to every call, and throws after ten calls.
 *
 * A retry loop that lost its bound would otherwise run out of memory without failing a test; with this
 * mock it fails the test on the eleventh call.
 *
 * @param answer - What every call resolves to.
 * @returns A mock to hand the directory or repository as the guarded write.
 */
export function lostRaces(answer: string): jest.Mock {
  let calls = 0
  return jest.fn().mockImplementation(async () => {
    calls += 1
    if (calls > CALL_BOUND) throw new Error('the write was retried without a bound')
    return answer
  })
}
