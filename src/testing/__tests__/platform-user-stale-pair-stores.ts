/**
 * @fileoverview Two honest wrong stores whose compare-and-set is sound against a repeated write of one
 * kind and unsound against another. One locks only the writes that take admin standing away; the other
 * compares the pair on an earlier read and re-checks only the column it writes. Spec-only.
 *
 * @layer Testing
 */

import type { IPlatformUserRepository as Repository } from '../../server/interfaces/platform-user-repository.interface'
import type { Fault } from './platform-user-fault-rows'

type RoleParams = Parameters<NonNullable<Repository['updateRole']>>[0]
type StatusParams = Parameters<NonNullable<Repository['updateStatusGuarded']>>[0]

/** What an earlier read and a turn of the event loop leave: the account as it is by the time of the write. */
async function afterATurn<S extends 'role_changed' | 'status_changed'>(
  good: Repository,
  p: { userId: string; expectedRole: string; expectedStatus: string },
  stale: S
): Promise<{ role: string; status: string } | 'not_found' | S> {
  const earlier = await good.findById(p.userId)
  if (earlier === null) return 'not_found'
  if (earlier.role !== p.expectedRole || earlier.status !== p.expectedStatus) return stale
  await new Promise((resolve) => setImmediate(resolve))
  return (await good.findById(p.userId)) ?? 'not_found'
}

const isAnswer = (v: unknown): v is string => typeof v === 'string'

/** The role write `p` with the pair it names replaced by `pair`. */
const roleWith = (p: RoleParams, pair: Partial<RoleParams>): RoleParams => ({ ...p, ...pair })
const statusWith = (p: StatusParams, pair: Partial<StatusParams>): StatusParams => ({
  ...p,
  ...pair
})

/**
 * Store (a): a write that removes admin standing, by role or by a blocking status, is decided in one
 * atomic step; any other write reads, compares, waits, then writes what it finds.
 */
export const locksOnlyTheRemovals: Fault = (good) => ({
  updateRole: async (p) => {
    if (p.protectedRole !== undefined && p.role !== p.protectedRole) {
      return (await good.updateRole?.(p)) ?? 'not_found'
    }
    const now = await afterATurn(good, p, 'role_changed')
    if (isAnswer(now)) return now
    return (
      (await good.updateRole?.(
        roleWith(p, { expectedRole: now.role, expectedStatus: now.status })
      )) ?? 'not_found'
    )
  },
  updateStatusGuarded: async (p) => {
    if ((p.blockedStatuses ?? []).includes(p.status)) {
      return (await good.updateStatusGuarded?.(p)) ?? 'not_found'
    }
    const now = await afterATurn(good, p, 'status_changed')
    if (isAnswer(now)) return now
    return (
      (await good.updateStatusGuarded?.(
        statusWith(p, { expectedRole: now.role, expectedStatus: now.status })
      )) ?? 'not_found'
    )
  }
})

/**
 * Store (b): both methods compare the pair on an earlier read; the atomic step re-checks only the
 * column being written.
 */
export const rechecksOnlyItsColumn: Fault = (good) => ({
  updateRole: async (p) => {
    const now = await afterATurn(good, p, 'role_changed')
    if (isAnswer(now)) return now
    return (await good.updateRole?.(roleWith(p, { expectedStatus: now.status }))) ?? 'not_found'
  },
  updateStatusGuarded: async (p) => {
    const now = await afterATurn(good, p, 'status_changed')
    if (isAnswer(now)) return now
    return (
      (await good.updateStatusGuarded?.(statusWith(p, { expectedRole: now.role }))) ?? 'not_found'
    )
  }
})
