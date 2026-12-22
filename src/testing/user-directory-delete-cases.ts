/**
 * @fileoverview The removal cases of the user directory conformance kit: the tenant scope of
 * `deleteGuarded`, the expected role, the last-holder check, and the two removals that race to take
 * the last two holders of the protected role.
 *
 * @layer Testing
 */

import { together } from './case-kit'
import { expectThat, type DirectoryKit, type DirectoryKitCase } from './user-directory-case-kit'

/**
 * Removes the account over the role it holds, or over `expectedRole`, with the last-holder check for
 * the admin role or without it.
 */
async function remove(
  kit: DirectoryKit,
  tenantId: string,
  account: { id: string; role: string },
  guarded = true,
  expectedRole = account.role
): Promise<string> {
  const v = kit.adapter.vocabulary
  return await kit.deleteWrite()({
    tenantId,
    userId: account.id,
    expectedRole,
    ...(guarded ? { protectedRole: v.adminRole, blockedStatuses: [v.blockedStatus] } : {})
  })
}

async function removesAndMisses(kit: DirectoryKit): Promise<void> {
  const [tenantId, other] = [kit.freshTenant(), kit.freshTenant()]
  const user = await kit.seed(tenantId)
  const victim = await kit.seed(tenantId)
  expectThat((await remove(kit, tenantId, user)) === 'ok', 'a removal must answer ok')
  expectThat(!(await kit.exists(tenantId, user.id)), 'ok must have removed the account')
  expectThat(
    (await remove(kit, other, victim)) === 'not_found',
    "a removal must not reach another tenant's account"
  )
  expectThat(
    await kit.exists(tenantId, victim.id),
    "a removal must not remove another tenant's account"
  )
  expectThat(
    (await remove(kit, tenantId, user)) === 'not_found',
    'a removal of an account that is already gone must answer not_found'
  )
}

async function removesLastAdmin(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const v = kit.adapter.vocabulary
  const sole = await kit.seed(tenantId, { role: v.adminRole })
  await kit.seed(tenantId, { role: v.adminRole, status: v.blockedStatus })
  await kit.seed(kit.freshTenant(), { role: v.adminRole })
  expectThat(
    (await remove(kit, tenantId, sole)) === 'last_admin',
    'removing the only admin of the tenant outside a blocked status must answer last_admin, a blocked admin and an admin of another tenant do not count'
  )
  expectThat(await kit.exists(tenantId, sole.id), 'last_admin must remove nothing')
  expectThat(
    (await remove(kit, tenantId, sole, false)) === 'ok',
    'without a protectedRole there is no last-holder check'
  )
}

async function removesBlockedAdmin(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const v = kit.adapter.vocabulary
  const blocked = await kit.seed(tenantId, { role: v.adminRole, status: v.blockedStatus })
  expectThat(
    (await remove(kit, tenantId, blocked)) === 'ok',
    'removing a blocked admin is never the last admin'
  )
}

async function removesMemberBesideAdmin(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const v = kit.adapter.vocabulary
  await kit.seed(tenantId, { role: v.adminRole })
  const member = await kit.seed(tenantId)
  expectThat(
    (await remove(kit, tenantId, member)) === 'ok',
    'removing an account that is not a holder is never last_admin'
  )
}

async function racingRemovals(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const v = kit.adapter.vocabulary
  const [a, b] = [
    await kit.seed(tenantId, { role: v.adminRole }),
    await kit.seed(tenantId, { role: v.adminRole })
  ]
  const answers = await together([remove(kit, tenantId, a), remove(kit, tenantId, b)])
  expectThat(
    [...answers].sort().join() === 'last_admin,ok',
    `two removals: one must apply and the other must answer last_admin, got ${answers.join()}`
  )
  expectThat(
    (await kit.admins(tenantId)).length === 1,
    'two removals: exactly one admin must remain'
  )
}

/** Removes the account over `expectedRole`, with the last-holder check on. */
function removeStale(
  kit: DirectoryKit,
  tenantId: string,
  account: { id: string; role: string },
  expectedRole: string
): Promise<string> {
  return remove(kit, tenantId, account, true, expectedRole)
}

async function refusesStaleRole(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const v = kit.adapter.vocabulary
  const member = await kit.seed(tenantId)
  const stale = await removeStale(kit, tenantId, member, v.adminRole)
  expectThat(
    stale === 'role_changed',
    `a removal whose expected role is stale must answer role_changed, got ${stale}`
  )
  expectThat(await kit.exists(tenantId, member.id), 'a stale removal must remove nothing')
  const sole = await kit.seed(tenantId, { role: v.adminRole })
  const first = await removeStale(kit, tenantId, sole, v.memberRole)
  expectThat(
    first === 'role_changed',
    `a stale expected role must answer role_changed before the last-holder check, got ${first}`
  )
  expectThat(
    await kit.exists(tenantId, sole.id),
    'a stale removal of the only admin must remove nothing'
  )
}

/** The removal cases. */
export const deleteCases: DirectoryKitCase[] = [
  { name: 'write.delete.ok-and-not-found', run: removesAndMisses },
  { name: 'write.delete.last-admin', run: removesLastAdmin },
  { name: 'write.delete.blocked-admin', run: removesBlockedAdmin },
  { name: 'write.delete.member-beside-admin', run: removesMemberBesideAdmin },
  { name: 'write.delete.stale-expected-role', run: refusesStaleRole },
  { name: 'write.concurrent.two-removals-keep-an-admin', run: racingRemovals }
]
