/**
 * @fileoverview The blocked-status spelling cases of the user directory conformance kit: a status is
 * blocked when it equals an entry of `blockedStatuses` ignoring letter case, as sign-in decides it, for
 * the status a write sets, the status an account holds and the status of every other holder.
 *
 * @layer Testing
 */

import { expectThat, type DirectoryKit, type DirectoryKitCase } from './user-directory-case-kit'

/**
 * `status` in a letter case other than the one a host stores it in: upper case, or lower case when upper
 * case is the status itself. A status with no letters comes back unchanged, and a case built on it
 * passes whatever the directory does. So does a status whose other spelling is not equal to it ignoring
 * letter case (`'ß'` upper-cases to `'SS'`): it comes back unchanged, because a correct store would not
 * count that spelling as blocked.
 */
export function respelled(status: string): string {
  const upper = status.toUpperCase()
  const other = upper === status ? status.toLowerCase() : upper
  return other.toLowerCase() === status.toLowerCase() ? other : status
}

const guard = (kit: DirectoryKit): { protectedRole: string; blockedStatuses: string[] } => {
  const v = kit.adapter.vocabulary
  return { protectedRole: v.adminRole, blockedStatuses: [respelled(v.blockedStatus)] }
}

async function roleOtherHolder(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const v = kit.adapter.vocabulary
  const sole = await kit.seed(tenantId, { role: v.adminRole })
  await kit.seed(tenantId, { role: v.adminRole, status: v.blockedStatus })
  const answer = await kit.roleWrite()({
    ...guard(kit),
    tenantId,
    userId: sole.id,
    expectedRole: v.adminRole,
    expectedStatus: v.activeStatus,
    role: v.memberRole
  })
  expectThat(
    answer === 'last_admin',
    'an admin stored in a blocked status counts as blocked when blockedStatuses spells it in another letter case, so demoting the only other admin must answer last_admin'
  )
}

async function statusWritten(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const v = kit.adapter.vocabulary
  const sole = await kit.seed(tenantId, { role: v.adminRole })
  const answer = await kit.statusWrite()({
    ...guard(kit),
    tenantId,
    userId: sole.id,
    expectedRole: v.adminRole,
    expectedStatus: v.activeStatus,
    status: v.blockedStatus
  })
  expectThat(
    answer === 'last_admin',
    'a status that blockedStatuses spells in another letter case is blocked, so blocking the only admin with it must answer last_admin'
  )
}

async function statusOtherHolder(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const v = kit.adapter.vocabulary
  const sole = await kit.seed(tenantId, { role: v.adminRole })
  await kit.seed(tenantId, { role: v.adminRole, status: v.blockedStatus })
  const answer = await kit.statusWrite()({
    ...guard(kit),
    tenantId,
    userId: sole.id,
    expectedRole: v.adminRole,
    expectedStatus: v.activeStatus,
    status: v.blockedStatus
  })
  expectThat(
    answer === 'last_admin',
    'an admin stored in a blocked status counts as blocked when blockedStatuses spells it in another letter case, so blocking the only other admin must answer last_admin'
  )
}

async function deleteTarget(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const v = kit.adapter.vocabulary
  const blocked = await kit.seed(tenantId, { role: v.adminRole, status: v.blockedStatus })
  const answer = await kit.deleteWrite()({
    ...guard(kit),
    tenantId,
    userId: blocked.id,
    expectedRole: v.adminRole
  })
  expectThat(
    answer === 'ok',
    'an admin whose status blockedStatuses spells in another letter case is blocked, so removing it must not answer last_admin'
  )
}

async function deleteOtherHolder(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const v = kit.adapter.vocabulary
  const sole = await kit.seed(tenantId, { role: v.adminRole })
  await kit.seed(tenantId, { role: v.adminRole, status: v.blockedStatus })
  const answer = await kit.deleteWrite()({
    ...guard(kit),
    tenantId,
    userId: sole.id,
    expectedRole: v.adminRole
  })
  expectThat(
    answer === 'last_admin',
    'an admin stored in a blocked status counts as blocked when blockedStatuses spells it in another letter case, so removing the only other admin must answer last_admin'
  )
}

/** The spelling cases. */
export const spellingCases: DirectoryKitCase[] = [
  { name: 'write.role.spelling-other-holder', run: roleOtherHolder },
  { name: 'write.status.spelling-written', run: statusWritten },
  { name: 'write.status.spelling-other-holder', run: statusOtherHolder },
  { name: 'write.delete.spelling-target', run: deleteTarget },
  { name: 'write.delete.spelling-other-holder', run: deleteOtherHolder }
]
