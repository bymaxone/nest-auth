/**
 * @fileoverview Directories that compare a status to `blockedStatuses` by exact letter case, and the
 * message rows that pin the failure of each spelling case. Spec-only data.
 *
 * @layer Testing
 */

import type { Base, Mutation, Row } from './user-directory-mutations'
import { roleOf, statusOf } from './user-directory-mutations'

type Delete = NonNullable<Base['deleteGuarded']>

/**
 * The entries of `blockedStatuses` an exact comparison honors: those that equal a status the tenant's
 * accounts hold, or `written`.
 */
async function exactEntries(
  base: Base,
  tenantId: string,
  entries: readonly string[] | undefined,
  written: string | undefined
): Promise<string[]> {
  const held = (await base.list({ tenantId, limit: 100 })).items.map((r) => r.status)
  return entries?.filter((e) => e === written || held.includes(e)) ?? []
}

/** A role write, a status write and a removal that compare statuses by exact case. */
const exactCase: Mutation = (base) => ({
  updateRole: async (p) =>
    await roleOf(base)({
      ...p,
      blockedStatuses: await exactEntries(base, p.tenantId, p.blockedStatuses, undefined)
    }),
  updateStatusGuarded: async (p) =>
    await statusOf(base)({
      ...p,
      blockedStatuses: await exactEntries(base, p.tenantId, p.blockedStatuses, p.status)
    }),
  deleteGuarded: async (p) =>
    await (base.deleteGuarded as Delete)({
      ...p,
      blockedStatuses: await exactEntries(base, p.tenantId, p.blockedStatuses, undefined)
    })
})

const HOLDER =
  'an admin stored in a blocked status counts as blocked when blockedStatuses spells it in another letter case'

/** One row per spelling case. */
export const spellingRows: readonly Row[] = [
  {
    name: 'write.role.spelling-other-holder',
    why: 'the other admin counts as active when the entry differs in case',
    message: `${HOLDER}, so demoting the only other admin must answer last_admin`,
    mutate: exactCase
  },
  {
    name: 'write.status.spelling-written',
    why: 'the written status is not blocked when the entry differs in case',
    message:
      'a status that blockedStatuses spells in another letter case is blocked, so blocking the only admin with it must answer last_admin',
    mutate: exactCase
  },
  {
    name: 'write.status.spelling-other-holder',
    why: 'the other admin counts as active when the entry differs in case',
    message: `${HOLDER}, so blocking the only other admin must answer last_admin`,
    mutate: exactCase
  },
  {
    name: 'write.delete.spelling-target',
    why: 'a blocked admin is the last admin when the entry differs in case',
    message:
      'an admin whose status blockedStatuses spells in another letter case is blocked, so removing it must not answer last_admin',
    mutate: exactCase
  },
  {
    name: 'write.delete.spelling-other-holder',
    why: 'the other admin counts as active when the entry differs in case',
    message: `${HOLDER}, so removing the only other admin must answer last_admin`,
    mutate: exactCase
  }
]
