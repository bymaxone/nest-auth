/**
 * @fileoverview The write cases of the user directory conformance kit: the compare-and-set on the
 * role and the status together, the blocked-status guard, the last-holder check and the two writes
 * that race to remove the last holder.
 *
 * @layer Testing
 */

import { together } from './case-kit'
import { expectThat, type DirectoryKit, type DirectoryKitCase } from './user-directory-case-kit'

/** The answers of a role write and of a guarded status write, for the shared assertions. */
type Answer = string

/** The tenant's roles and statuses as the kit's vocabulary names them. */
const vocab = (kit: DirectoryKit): DirectoryKit['adapter']['vocabulary'] => kit.adapter.vocabulary

/** Demotes `userId`, judged on the role and the status the account holds now. */
async function demote(
  kit: DirectoryKit,
  tenantId: string,
  userId: string,
  over: { expectedRole?: string; expectedStatus?: string; guarded?: boolean } = {}
): Promise<Answer> {
  const v = vocab(kit)
  return await kit.roleWrite()({
    tenantId,
    userId,
    expectedRole: over.expectedRole ?? v.adminRole,
    expectedStatus: over.expectedStatus ?? v.activeStatus,
    role: v.memberRole,
    ...(over.guarded === false
      ? {}
      : { protectedRole: v.adminRole, blockedStatuses: [v.blockedStatus] })
  })
}

/** Blocks `userId`, judged on the status and the role the account holds now. */
async function block(
  kit: DirectoryKit,
  tenantId: string,
  userId: string,
  over: { expectedRole?: string; expectedStatus?: string } = {}
): Promise<Answer> {
  const v = vocab(kit)
  return await kit.statusWrite()({
    tenantId,
    userId,
    expectedStatus: over.expectedStatus ?? v.activeStatus,
    expectedRole: over.expectedRole ?? v.adminRole,
    status: v.blockedStatus,
    protectedRole: v.adminRole,
    blockedStatuses: [v.blockedStatus]
  })
}

async function roleWritesAndMisses(kit: DirectoryKit): Promise<void> {
  const [tenantId, other] = [kit.freshTenant(), kit.freshTenant()]
  const v = vocab(kit)
  const user = await kit.seed(tenantId, { role: v.adminRole })
  await kit.seed(tenantId, { role: v.adminRole })
  expectThat(
    (await demote(kit, tenantId, user.id)) === 'ok',
    'a matching role write must answer ok'
  )
  expectThat(
    (await kit.rowOf(tenantId, user.id)).role === v.memberRole,
    'ok must have written the role'
  )
  const victim = await kit.seed(tenantId, { role: v.adminRole })
  expectThat(
    (await demote(kit, other, victim.id)) === 'not_found',
    "a role write must not reach another tenant's account"
  )
  expectThat(
    (await kit.rowOf(tenantId, victim.id)).role === v.adminRole,
    "a role write must not change another tenant's account"
  )
  expectThat(
    (await demote(kit, tenantId, 'missing')) === 'not_found',
    'a role write on an account that does not exist must answer not_found'
  )
}

async function rolePairCompare(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const v = vocab(kit)
  const user = await kit.seed(tenantId, { role: v.adminRole, status: v.blockedStatus })
  await kit.seed(tenantId, { role: v.adminRole })
  const wrongStatus = await demote(kit, tenantId, user.id)
  const wrongRole = await demote(kit, tenantId, user.id, {
    expectedRole: v.memberRole,
    expectedStatus: v.blockedStatus
  })
  expectThat(
    wrongStatus === 'role_changed',
    'a role write whose expected status is stale must answer role_changed'
  )
  expectThat(
    wrongRole === 'role_changed',
    'a role write whose expected role is stale must answer role_changed'
  )
  const row = await kit.rowOf(tenantId, user.id)
  expectThat(row.role === v.adminRole, 'a stale role write must not change the role')
  expectThat(row.status === v.blockedStatus, 'a stale role write must not change the status')
}

async function roleLastAdmin(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const v = vocab(kit)
  const sole = await kit.seed(tenantId, { role: v.adminRole })
  await kit.seed(tenantId, { role: v.adminRole, status: v.blockedStatus })
  await kit.seed(kit.freshTenant(), { role: v.adminRole })
  expectThat(
    (await demote(kit, tenantId, sole.id)) === 'last_admin',
    'demoting the only admin of the tenant outside a blocked status must answer last_admin, a blocked admin and an admin of another tenant do not count'
  )
  expectThat((await kit.admins(tenantId)).join() === sole.id, 'last_admin must write nothing')
  expectThat(
    (await demote(kit, tenantId, sole.id, { guarded: false })) === 'ok',
    'without a protectedRole there is no last-holder check'
  )
  const member = await kit.seed(tenantId)
  const promoted = await kit.roleWrite()({
    tenantId,
    userId: member.id,
    expectedRole: v.memberRole,
    expectedStatus: v.activeStatus,
    role: v.adminRole,
    protectedRole: v.adminRole
  })
  expectThat(
    promoted === 'ok',
    'a role write on an account that is not a holder is never last_admin'
  )
}

async function statusWritesAndMisses(kit: DirectoryKit): Promise<void> {
  const [tenantId, other] = [kit.freshTenant(), kit.freshTenant()]
  const v = vocab(kit)
  const user = await kit.seed(tenantId, { role: v.adminRole })
  await kit.seed(tenantId, { role: v.adminRole })
  expectThat(
    (await block(kit, tenantId, user.id)) === 'ok',
    'a matching status write must answer ok'
  )
  expectThat(
    (await kit.rowOf(tenantId, user.id)).status === v.blockedStatus,
    'ok must have written the status'
  )
  const victim = await kit.seed(tenantId, { role: v.adminRole })
  expectThat(
    (await block(kit, other, victim.id)) === 'not_found',
    "a status write must not reach another tenant's account"
  )
  expectThat(
    (await kit.rowOf(tenantId, victim.id)).status === v.activeStatus,
    "a status write must not change another tenant's account"
  )
  expectThat(
    (await block(kit, tenantId, 'missing')) === 'not_found',
    'a status write on an account that does not exist must answer not_found'
  )
}

async function statusPairCompare(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const v = vocab(kit)
  const user = await kit.seed(tenantId, { role: v.adminRole })
  await kit.seed(tenantId, { role: v.adminRole })
  const wrongStatus = await block(kit, tenantId, user.id, { expectedStatus: v.blockedStatus })
  const wrongRole = await block(kit, tenantId, user.id, { expectedRole: v.memberRole })
  expectThat(
    wrongStatus === 'status_changed',
    'a status write whose expected status is stale must answer status_changed'
  )
  expectThat(
    wrongRole === 'status_changed',
    'a status write whose expected role is stale must answer status_changed'
  )
  const row = await kit.rowOf(tenantId, user.id)
  expectThat(row.status === v.activeStatus, 'a stale status write must not change the status')
  expectThat(row.role === v.adminRole, 'a stale status write must not change the role')
}

async function statusLastAdmin(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const v = vocab(kit)
  const sole = await kit.seed(tenantId, { role: v.adminRole })
  await kit.seed(tenantId, { role: v.adminRole, status: v.blockedStatus })
  await kit.seed(kit.freshTenant(), { role: v.adminRole })
  expectThat(
    (await block(kit, tenantId, sole.id)) === 'last_admin',
    'blocking the only admin of the tenant outside a blocked status must answer last_admin, an admin of another tenant does not count'
  )
  expectThat(
    (await kit.rowOf(tenantId, sole.id)).status === v.activeStatus,
    'last_admin must write nothing'
  )
  const member = await kit.seed(tenantId)
  expectThat(
    (await block(kit, tenantId, member.id, { expectedRole: v.memberRole })) === 'ok',
    'blocking a non-admin is never the last admin'
  )
}

/** Two admins removing each other's admin standing at once leave exactly one admin. */
async function racingWrites(
  kit: DirectoryKit,
  write: (tenantId: string, userId: string) => Promise<Answer>,
  what: string
): Promise<void> {
  const tenantId = kit.freshTenant()
  const v = vocab(kit)
  const [a, b] = [
    await kit.seed(tenantId, { role: v.adminRole }),
    await kit.seed(tenantId, { role: v.adminRole })
  ]
  const answers = await together([write(tenantId, a.id), write(tenantId, b.id)])
  expectThat(
    [...answers].sort().join() === 'last_admin,ok',
    `${what}: one write must apply and the other must answer last_admin, got ${answers.join()}`
  )
  expectThat((await kit.admins(tenantId)).length === 1, `${what}: exactly one admin must remain`)
}

async function racingDemotions(kit: DirectoryKit): Promise<void> {
  await racingWrites(kit, (t, u) => demote(kit, t, u), 'two demotions')
}

async function racingBlocks(kit: DirectoryKit): Promise<void> {
  await racingWrites(kit, (t, u) => block(kit, t, u), 'two blocks')
}

/**
 * Writes the verified flag of `userId` to `to`, judged on the flag the account holds now and on the role it
 * holds, which is the member role a seeded account starts with unless `role` says otherwise.
 */
async function setVerified(
  kit: DirectoryKit,
  tenantId: string,
  userId: string,
  expected: boolean,
  to = !expected,
  role = kit.adapter.vocabulary.memberRole
): Promise<Answer> {
  return await kit.emailWrite()({
    tenantId,
    userId,
    expectedEmailVerified: expected,
    expectedRole: role,
    emailVerified: to
  })
}

async function emailWritesAndMisses(kit: DirectoryKit): Promise<void> {
  const [tenantId, other] = [kit.freshTenant(), kit.freshTenant()]
  const user = await kit.seed(tenantId)
  expectThat(
    (await setVerified(kit, tenantId, user.id, true)) === 'ok',
    'a matching verified-flag write must answer ok'
  )
  expectThat(
    !(await kit.rowOf(tenantId, user.id)).emailVerified,
    'ok must have written the verified flag'
  )
  const victim = await kit.seed(tenantId)
  expectThat(
    (await setVerified(kit, other, victim.id, true)) === 'not_found',
    "a verified-flag write must not reach another tenant's account"
  )
  expectThat(
    (await kit.rowOf(tenantId, victim.id)).emailVerified,
    "a verified-flag write must not change another tenant's account"
  )
  expectThat(
    (await setVerified(kit, tenantId, 'missing', true)) === 'not_found',
    'a verified-flag write on an account that does not exist must answer not_found'
  )
}

async function emailCompare(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const [verified, unverified] = [
    await kit.seed(tenantId),
    await kit.seed(tenantId, { emailVerified: false })
  ]
  expectThat(
    (await setVerified(kit, tenantId, verified.id, false, false)) === 'email_verified_changed',
    'a verified-flag write whose expected flag is stale must answer email_verified_changed'
  )
  expectThat(
    (await setVerified(kit, tenantId, unverified.id, true)) === 'email_verified_changed',
    'a verified-flag write expecting a verified account must answer email_verified_changed when it is not'
  )
  expectThat(
    (await kit.rowOf(tenantId, verified.id)).emailVerified,
    'a stale verified-flag write must not change the flag'
  )
  expectThat(
    !(await kit.rowOf(tenantId, unverified.id)).emailVerified,
    'a stale verified-flag write must not verify the account'
  )
}

async function emailRoleCompare(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const { adminRole, memberRole } = kit.adapter.vocabulary
  const user = await kit.seed(tenantId, { role: adminRole })
  expectThat(
    (await setVerified(kit, tenantId, user.id, true, false, memberRole)) === 'role_changed',
    'a verified-flag write whose expected role is stale must answer role_changed'
  )
  expectThat(
    (await kit.rowOf(tenantId, user.id)).emailVerified,
    'a verified-flag write whose expected role is stale must not change the flag'
  )
  expectThat(
    (await setVerified(kit, tenantId, user.id, true, false, adminRole)) === 'ok',
    'a verified-flag write on the role the account holds must answer ok'
  )
  expectThat(
    !(await kit.rowOf(tenantId, user.id)).emailVerified,
    'a verified-flag write on the role the account holds must write the flag'
  )
}

async function emailNoopAndRaise(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const [verified, unverified, raised] = [
    await kit.seed(tenantId),
    await kit.seed(tenantId, { emailVerified: false }),
    await kit.seed(tenantId, { emailVerified: false })
  ]
  expectThat(
    (await setVerified(kit, tenantId, verified.id, true, true)) === 'ok',
    'a verified-flag write that leaves a verified flag as it is must answer ok'
  )
  expectThat(
    (await setVerified(kit, tenantId, unverified.id, false, false)) === 'ok',
    'a verified-flag write that leaves an unverified flag as it is must answer ok'
  )
  expectThat(
    (await kit.rowOf(tenantId, verified.id)).emailVerified,
    'a verified-flag write that leaves a verified flag as it is must not change it'
  )
  expectThat(
    !(await kit.rowOf(tenantId, unverified.id)).emailVerified,
    'a verified-flag write that leaves an unverified flag as it is must not change it'
  )
  expectThat(
    (await setVerified(kit, tenantId, raised.id, false, true)) === 'ok' &&
      (await kit.rowOf(tenantId, raised.id)).emailVerified,
    'ok must have written the verified flag toward verified'
  )
}

async function racingVerifiedWrites(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const user = await kit.seed(tenantId)
  const answers = await together([
    setVerified(kit, tenantId, user.id, true),
    setVerified(kit, tenantId, user.id, true)
  ])
  expectThat(
    [...answers].sort().join() === 'email_verified_changed,ok',
    `two verified-flag writes on one flag: one must apply and the other must answer email_verified_changed, got ${answers.join()}`
  )
}

/** The write cases. */
export const writeCases: DirectoryKitCase[] = [
  { name: 'write.role.ok-and-not-found', run: roleWritesAndMisses },
  { name: 'write.role.pair-compare', run: rolePairCompare },
  { name: 'write.role.last-admin', run: roleLastAdmin },
  { name: 'write.status.ok-and-not-found', run: statusWritesAndMisses },
  { name: 'write.status.pair-compare', run: statusPairCompare },
  { name: 'write.status.last-admin', run: statusLastAdmin },
  { name: 'write.email-verified.ok-and-not-found', run: emailWritesAndMisses },
  { name: 'write.email-verified.compare', run: emailCompare },
  { name: 'write.email-verified.role-compare', run: emailRoleCompare },
  { name: 'write.email-verified.noop-and-raise', run: emailNoopAndRaise },
  { name: 'write.concurrent.two-verified-writes-one-wins', run: racingVerifiedWrites },
  {
    name: 'write.concurrent.two-demotions-keep-an-admin',
    run: racingDemotions
  },
  {
    name: 'write.concurrent.two-blocks-keep-an-admin',
    run: racingBlocks
  }
]
