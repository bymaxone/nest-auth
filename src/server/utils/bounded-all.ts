/**
 * @fileoverview Runs a call for each item of a list with a fixed bound on how many are in flight.
 *
 * A page of members needs one read per row when the host's repository has no batch method, and a
 * count of members per workspace needs one per row of a list. Starting a hundred of them at once
 * would hold a hundred connections for one request, so they run in groups.
 *
 * @layer Utility
 */

import { allOf, awaiting, checked } from './settle'

/** The most calls of one {@link mapBounded} that are in flight at the same time. */
export const MAX_IN_FLIGHT = 10

/**
 * Calls `call` for each item, `MAX_IN_FLIGHT` at a time, and answers the values in the order of
 * the items.
 *
 * A group is started together and waited for before the next one starts, so the first failure of a
 * group ends the whole run and no later group is started.
 *
 * @param items - What to call for.
 * @param call - The call for one item.
 * @returns One value per item, in order.
 */
export async function mapBounded<T, R>(
  items: readonly T[],
  call: (item: T) => PromiseLike<R> | R
): Promise<R[]> {
  const values: R[] = []
  for (let start = 0; start < items.length; start += MAX_IN_FLIGHT) {
    const { value: group } = await awaiting(
      allOf(items.slice(start, start + MAX_IN_FLIGHT).map(call))
    )
    for (const value of group) values.push(value)
  }
  return checked(values)
}
