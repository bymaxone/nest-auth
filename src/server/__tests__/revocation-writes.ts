/**
 * @fileoverview Reads what a mocked revocation write was asked to blacklist.
 *
 * @layer Test
 */

/** The calls that wrote an access-token blacklist entry, among all revocation writes. */
export function blacklistCalls(write: jest.Mock): unknown[][] {
  return (write.mock.calls as unknown[][]).filter(([key]) => String(key).startsWith('rv:'))
}
