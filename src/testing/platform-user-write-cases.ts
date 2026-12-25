/**
 * @fileoverview The write cases of the platform user conformance kit: `create` and its refusal of a
 * taken e-mail address, the compare-and-set on the role and the status together, the blocked-status
 * guard, the last-holder check and the writes that race to remove the last holder.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'

import type { CreatePlatformUserData } from '../server/interfaces/platform-user-repository.interface'
import {
  codeOf,
  EMAIL_TAKEN,
  expectThat,
  settleAll,
  type PlatformKit,
  type PlatformKitCase
} from './platform-user-case-kit'

/**
 * The status written in another letter case, or the status itself when no other spelling exists.
 * A guard that spells the blocked status differently must still count it as blocked.
 */
function respelled(status: string): string {
  return status === status.toUpperCase() ? status.toLowerCase() : status.toUpperCase()
}

const vocab = (kit: PlatformKit): PlatformKit['adapter']['vocabulary'] => kit.adapter.vocabulary

/** The data of a `create` for a fresh e-mail address. */
function newAccount(kit: PlatformKit, over: { email?: string } = {}): CreatePlatformUserData {
  const v = vocab(kit)
  return {
    email: over.email ?? `new-${randomUUID()}@conformance.test`,
    name: `Staff ${randomUUID()}`,
    passwordHash: `hash-${randomUUID()}`,
    role: v.memberRole,
    status: v.activeStatus
  }
}

/** Demotes `userId`, judged on the role and the status the account holds now. */
async function demote(
  kit: PlatformKit,
  userId: string,
  over: {
    expectedRole?: string
    expectedStatus?: string
    guarded?: boolean
    blocked?: string
  } = {}
): Promise<string> {
  const v = vocab(kit)
  return await kit.roleWrite()({
    userId,
    expectedRole: over.expectedRole ?? v.adminRole,
    expectedStatus: over.expectedStatus ?? v.activeStatus,
    role: v.memberRole,
    ...(over.guarded === false
      ? {}
      : { protectedRole: v.adminRole, blockedStatuses: [over.blocked ?? v.blockedStatus] })
  })
}

/** Blocks `userId`, judged on the status and the role the account holds now. */
async function block(
  kit: PlatformKit,
  userId: string,
  over: { expectedRole?: string; expectedStatus?: string; status?: string; blocked?: string } = {}
): Promise<string> {
  const v = vocab(kit)
  return await kit.statusWrite()({
    userId,
    expectedStatus: over.expectedStatus ?? v.activeStatus,
    expectedRole: over.expectedRole ?? v.adminRole,
    status: over.status ?? v.blockedStatus,
    protectedRole: v.adminRole,
    blockedStatuses: [over.blocked ?? v.blockedStatus]
  })
}

async function createOk(kit: PlatformKit): Promise<void> {
  const data = newAccount(kit)
  const row = await kit.create()({ ...data, role: vocab(kit).adminRole })
  expectThat(row.id !== '', 'create must answer the stored row with its id')
  expectThat(
    row.email === data.email && row.name === data.name,
    'create must store the e-mail and the name it was given'
  )
  expectThat(
    row.role === vocab(kit).adminRole && row.status === data.status,
    'create must store the role and the status it was given'
  )
  expectThat(row.passwordHash === data.passwordHash, 'create must store the hash it was given')
  expectThat(!row.mfaEnabled, 'a created account must start with MFA disabled')
  const found = await kit.adapter.repository.findByEmail(data.email)
  expectThat(found?.id === row.id, 'findByEmail must find the account create stored')
  expectThat(
    (await kit.rowOf(row.id)).email === data.email,
    'list must return the account create stored'
  )
}

async function createDuplicate(kit: PlatformKit): Promise<void> {
  const data = newAccount(kit)
  const first = await kit.create()(data)
  for (const email of [data.email, data.email.toUpperCase()]) {
    const [outcome] = await settleAll([
      kit.create()({ ...newAccount(kit), email, role: vocab(kit).adminRole })
    ])
    const refused = outcome?.ok === true ? 'created' : (codeOf(outcome?.error) ?? 'untyped')
    expectThat(
      refused === EMAIL_TAKEN,
      `a taken e-mail address (${email}) must be refused with ${EMAIL_TAKEN}, got ${refused}`
    )
  }
  const kept = await kit.adapter.repository.findByEmail(data.email)
  expectThat(
    kept?.id === first.id &&
      kept.passwordHash === data.passwordHash &&
      kept.name === data.name &&
      kept.role === data.role,
    'a refused create must leave the first account unchanged, its hash included'
  )
  expectThat((await kit.collect()).length === 1, 'a refused create must not write a second row')
}

async function createConcurrent(kit: PlatformKit): Promise<void> {
  const { email } = newAccount(kit)
  const create = kit.create()
  const outcomes = await settleAll(
    Array.from({ length: 4 }, async () => await create(newAccount(kit, { email })))
  )
  const fulfilled = outcomes.filter((o) => o.ok)
  expectThat(
    fulfilled.length === 1,
    `of concurrent creates for one e-mail address exactly one must be stored, got ${fulfilled.length}`
  )
  expectThat(
    outcomes.every((o) => o.ok || codeOf(o.error) === EMAIL_TAKEN),
    `the creates that lose the race must be refused with ${EMAIL_TAKEN}`
  )
  expectThat((await kit.collect()).length === 1, 'concurrent creates must leave one row')
}

/** Concurrent creates for one address spelled in three letter cases leave one account. */
async function createConcurrentSpellings(kit: PlatformKit): Promise<void> {
  const base = newAccount(kit).email
  const spellings = [base, base.toUpperCase(), `${base.slice(0, 1).toUpperCase()}${base.slice(1)}`]
  const create = kit.create()
  const outcomes = await settleAll(
    spellings.map(async (email) => await create(newAccount(kit, { email })))
  )
  expectThat(
    outcomes.filter((o) => o.ok).length === 1,
    'of concurrent creates for one address in different letter cases exactly one must be stored'
  )
  expectThat(
    outcomes.every((o) => o.ok || codeOf(o.error) === EMAIL_TAKEN),
    `the creates that lose the race must be refused with ${EMAIL_TAKEN}`
  )
  expectThat(
    (await kit.collect()).length === 1,
    'concurrent creates in different letter cases must leave one row'
  )
}

async function roleWritesAndMisses(kit: PlatformKit): Promise<void> {
  const v = vocab(kit)
  const user = await kit.seed({ role: v.adminRole })
  await kit.seed({ role: v.adminRole })
  expectThat((await demote(kit, user.id)) === 'ok', 'a matching role write must answer ok')
  expectThat((await kit.rowOf(user.id)).role === v.memberRole, 'ok must have written the role')
  expectThat(
    (await demote(kit, kit.missingId)) === 'not_found',
    'a role write on an account that does not exist must answer not_found'
  )
}

async function rolePairCompare(kit: PlatformKit): Promise<void> {
  const v = vocab(kit)
  const user = await kit.seed({ role: v.adminRole, status: v.blockedStatus })
  await kit.seed({ role: v.adminRole })
  const wrongStatus = await demote(kit, user.id)
  const wrongRole = await demote(kit, user.id, {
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
  const row = await kit.rowOf(user.id)
  expectThat(row.role === v.adminRole, 'a stale role write must not change the role')
  expectThat(row.status === v.blockedStatus, 'a stale role write must not change the status')
}

async function roleLastAdmin(kit: PlatformKit): Promise<void> {
  const v = vocab(kit)
  const sole = await kit.seed({ role: v.adminRole })
  await kit.seed({ role: v.adminRole, status: v.blockedStatus })
  expectThat(
    (await demote(kit, sole.id)) === 'last_admin',
    'demoting the only admin outside a blocked status must answer last_admin, a blocked admin does not count'
  )
  expectThat((await kit.admins()).join() === sole.id, 'last_admin must write nothing')
  expectThat(
    (await demote(kit, sole.id, { guarded: false })) === 'ok',
    'without a protectedRole there is no last-holder check'
  )
  const member = await kit.seed()
  const promoted = await kit.roleWrite()({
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

async function roleBlockedSoleHolder(kit: PlatformKit): Promise<void> {
  const v = vocab(kit)
  const sole = await kit.seed({ role: v.adminRole, status: v.blockedStatus })
  const answer = await demote(kit, sole.id, { expectedStatus: v.blockedStatus })
  expectThat(
    answer === 'last_admin',
    'a role write on the only admin must answer last_admin even when that admin is already in a blocked status'
  )
  expectThat((await kit.rowOf(sole.id)).role === v.adminRole, 'last_admin must write nothing')
}

async function statusBlockedSoleHolder(kit: PlatformKit): Promise<void> {
  const v = vocab(kit)
  const sole = await kit.seed({ role: v.adminRole, status: v.blockedStatus })
  const answer = await block(kit, sole.id, { expectedStatus: v.blockedStatus })
  expectThat(
    answer === 'last_admin',
    'writing a blocked status on the only admin must answer last_admin even when that admin is already in a blocked status'
  )
  expectThat((await kit.rowOf(sole.id)).status === v.blockedStatus, 'last_admin must write nothing')
}

async function statusWritesAndMisses(kit: PlatformKit): Promise<void> {
  const v = vocab(kit)
  const user = await kit.seed({ role: v.adminRole })
  await kit.seed({ role: v.adminRole })
  expectThat((await block(kit, user.id)) === 'ok', 'a matching status write must answer ok')
  expectThat(
    (await kit.rowOf(user.id)).status === v.blockedStatus,
    'ok must have written the status'
  )
  expectThat(
    (await block(kit, kit.missingId)) === 'not_found',
    'a status write on an account that does not exist must answer not_found'
  )
}

async function statusPairCompare(kit: PlatformKit): Promise<void> {
  const v = vocab(kit)
  const user = await kit.seed({ role: v.adminRole })
  await kit.seed({ role: v.adminRole })
  const wrongStatus = await block(kit, user.id, { expectedStatus: v.blockedStatus })
  const wrongRole = await block(kit, user.id, { expectedRole: v.memberRole })
  expectThat(
    wrongStatus === 'status_changed',
    'a status write whose expected status is stale must answer status_changed'
  )
  expectThat(
    wrongRole === 'status_changed',
    'a status write whose expected role is stale must answer status_changed'
  )
  const row = await kit.rowOf(user.id)
  expectThat(row.status === v.activeStatus, 'a stale status write must not change the status')
  expectThat(row.role === v.adminRole, 'a stale status write must not change the role')
}

async function statusLastAdmin(kit: PlatformKit): Promise<void> {
  const v = vocab(kit)
  const sole = await kit.seed({ role: v.adminRole })
  await kit.seed({ role: v.adminRole, status: v.blockedStatus })
  expectThat(
    (await block(kit, sole.id)) === 'last_admin',
    'blocking the only admin outside a blocked status must answer last_admin'
  )
  expectThat((await kit.rowOf(sole.id)).status === v.activeStatus, 'last_admin must write nothing')
  const member = await kit.seed()
  expectThat(
    (await block(kit, member.id, { expectedRole: v.memberRole })) === 'ok',
    'blocking a non-admin is never the last admin'
  )
  expectThat(
    (await block(kit, sole.id, { status: v.activeStatus })) === 'ok',
    'writing a status that is not blocked is never the last admin'
  )
}

/** Two admins removing each other's admin standing at once leave exactly one admin. */
async function racingWrites(
  kit: PlatformKit,
  write: (userId: string) => Promise<string>,
  what: string
): Promise<void> {
  const v = vocab(kit)
  const [a, b] = [await kit.seed({ role: v.adminRole }), await kit.seed({ role: v.adminRole })]
  const answers = (await settleAll([write(a.id), write(b.id)])).map((o) => {
    if (!o.ok) throw o.error
    return o.value
  })
  expectThat(
    [...answers].sort().join() === 'last_admin,ok',
    `${what}: one write must apply and the other must answer last_admin, got ${answers.join()}`
  )
  expectThat((await kit.admins()).length === 1, `${what}: exactly one admin must remain`)
}

/** A demotion and a block, each leaving the other account as the only admin, run together. */
async function roleAndStatusShareTheGuard(kit: PlatformKit): Promise<void> {
  const v = vocab(kit)
  const [a, b] = [await kit.seed({ role: v.adminRole }), await kit.seed({ role: v.adminRole })]
  const answers = (await settleAll([demote(kit, a.id), block(kit, b.id)])).map((o) => {
    if (!o.ok) throw o.error
    return o.value
  })
  expectThat(
    [...answers].sort().join() === 'last_admin,ok',
    `a role write and a status write that race to remove the last two admins: one must apply and the other must answer last_admin, got ${answers.join()}`
  )
  expectThat(
    (await kit.admins()).length === 1,
    'a role write and a status write must leave one admin'
  )
}

/** Two writes for one account that carry the same expected pair, with other admins present. */
async function sameAccountTwice(
  kit: PlatformKit,
  write: (userId: string) => Promise<string>,
  stale: string
): Promise<void> {
  const v = vocab(kit)
  const target = await kit.seed({ role: v.adminRole })
  await kit.seed({ role: v.adminRole })
  const answers = (await settleAll([write(target.id), write(target.id)])).map((o) => {
    if (!o.ok) throw o.error
    return o.value
  })
  expectThat(
    [...answers].sort().join() === ['ok', stale].join(),
    `two writes that expect the same role and status must not both apply: one ok and one ${stale}, got ${answers.join()}`
  )
}

const sameAccountDemoted = async (kit: PlatformKit): Promise<void> => {
  await sameAccountTwice(kit, async (u) => await demote(kit, u), 'role_changed')
}

const sameAccountBlocked = async (kit: PlatformKit): Promise<void> => {
  await sameAccountTwice(kit, async (u) => await block(kit, u), 'status_changed')
}

/** The answers of writes that run together, in the order the writes were given. */
async function answersOf(writes: Promise<string>[]): Promise<string[]> {
  return (await settleAll(writes)).map((o) => {
    if (!o.ok) throw o.error
    return o.value
  })
}

/** Promotes `userId` from the member role to the admin role. */
async function promote(kit: PlatformKit, userId: string): Promise<string> {
  const v = vocab(kit)
  return await kit.roleWrite()({
    userId,
    expectedRole: v.memberRole,
    expectedStatus: v.activeStatus,
    role: v.adminRole
  })
}

/** Two promotions of one member that expect the same pair: only one may apply. */
async function memberPromotedTwice(kit: PlatformKit): Promise<void> {
  const member = await kit.seed()
  const answers = await answersOf([promote(kit, member.id), promote(kit, member.id)])
  expectThat(
    [...answers].sort().join() === 'ok,role_changed',
    `two promotions that expect the same role and status must not both apply: one ok and one role_changed, got ${answers.join()}`
  )
}

/** Two moves of one account out of the blocked status that expect the same pair: only one may apply. */
async function accountUnblockedTwice(kit: PlatformKit): Promise<void> {
  const v = vocab(kit)
  const target = await kit.seed({ role: v.adminRole, status: v.blockedStatus })
  const answers = await answersOf(
    [0, 1].map(
      async () =>
        await block(kit, target.id, {
          expectedStatus: v.blockedStatus,
          status: v.activeStatus
        })
    )
  )
  expectThat(
    [...answers].sort().join() === 'ok,status_changed',
    `two moves out of the blocked status that expect the same role and status must not both apply: one ok and one status_changed, got ${answers.join()}`
  )
}

/** A role write and a status write for one admin that expect the same pair: the loser names its own column. */
async function roleAndStatusOnOneAdmin(kit: PlatformKit): Promise<void> {
  const v = vocab(kit)
  const target = await kit.seed({ role: v.adminRole })
  await kit.seed({ role: v.adminRole })
  const answers = await answersOf([demote(kit, target.id), block(kit, target.id)])
  expectThat(
    ['ok,status_changed', 'role_changed,ok'].includes(answers.join()),
    `a role write and a status write that expect the same role and status must not both apply: the loser answers its own stale value, ok,status_changed or role_changed,ok, got ${answers.join()}`
  )
}

/** A status no account holds, drawn for each case. */
const unusedStatus = (): string => randomUUID()

async function roleEveryBlockedStatus(kit: PlatformKit): Promise<void> {
  const v = vocab(kit)
  const sole = await kit.seed({ role: v.adminRole })
  await kit.seed({ role: v.adminRole, status: v.blockedStatus })
  const answer = await kit.roleWrite()({
    userId: sole.id,
    expectedRole: v.adminRole,
    expectedStatus: v.activeStatus,
    role: v.memberRole,
    protectedRole: v.adminRole,
    blockedStatuses: [unusedStatus(), v.blockedStatus]
  })
  expectThat(
    answer === 'last_admin',
    'every status in blockedStatuses is blocked, not only the first: an admin in the last one does not count as another holder'
  )
}

async function statusEveryBlockedStatus(kit: PlatformKit): Promise<void> {
  const v = vocab(kit)
  const sole = await kit.seed({ role: v.adminRole })
  const answer = await kit.statusWrite()({
    userId: sole.id,
    expectedRole: v.adminRole,
    expectedStatus: v.activeStatus,
    status: v.blockedStatus,
    protectedRole: v.adminRole,
    blockedStatuses: [unusedStatus(), v.blockedStatus]
  })
  expectThat(
    answer === 'last_admin',
    'every status in blockedStatuses is blocked, not only the first: writing the last one on the only admin must answer last_admin'
  )
  await kit.seed({ role: v.adminRole, status: v.blockedStatus })
  const other = await kit.statusWrite()({
    userId: sole.id,
    expectedRole: v.adminRole,
    expectedStatus: v.activeStatus,
    status: v.blockedStatus,
    protectedRole: v.adminRole,
    blockedStatuses: [unusedStatus(), v.blockedStatus]
  })
  expectThat(
    other === 'last_admin',
    'every status in blockedStatuses is blocked, not only the first: an admin in the last one does not count as another holder'
  )
}

const racingDemotions = async (kit: PlatformKit): Promise<void> => {
  await racingWrites(kit, async (u) => await demote(kit, u), 'two demotions')
}

const racingBlocks = async (kit: PlatformKit): Promise<void> => {
  await racingWrites(kit, async (u) => await block(kit, u), 'two blocks')
}

async function roleOtherHolder(kit: PlatformKit): Promise<void> {
  const v = vocab(kit)
  const sole = await kit.seed({ role: v.adminRole })
  await kit.seed({ role: v.adminRole, status: v.blockedStatus })
  const answer = await demote(kit, sole.id, { blocked: respelled(v.blockedStatus) })
  expectThat(
    answer === 'last_admin',
    'an admin stored in a blocked status counts as blocked when blockedStatuses spells it in another letter case, so demoting the only other admin must answer last_admin'
  )
}

async function statusWritten(kit: PlatformKit): Promise<void> {
  const v = vocab(kit)
  const sole = await kit.seed({ role: v.adminRole })
  const answer = await block(kit, sole.id, { blocked: respelled(v.blockedStatus) })
  expectThat(
    answer === 'last_admin',
    'a status that blockedStatuses spells in another letter case is blocked, so blocking the only admin with it must answer last_admin'
  )
}

async function statusOtherHolder(kit: PlatformKit): Promise<void> {
  const v = vocab(kit)
  const sole = await kit.seed({ role: v.adminRole })
  await kit.seed({ role: v.adminRole, status: v.blockedStatus })
  const answer = await block(kit, sole.id, { blocked: respelled(v.blockedStatus) })
  expectThat(
    answer === 'last_admin',
    'an admin stored in a blocked status counts as blocked when blockedStatuses spells it in another letter case, so blocking the only other admin must answer last_admin'
  )
}

/** The write cases. */
export const writeCases: PlatformKitCase[] = [
  { name: 'write.create-ok', run: createOk },
  { name: 'write.create-duplicate', run: createDuplicate },
  { name: 'write.create-concurrent', run: createConcurrent },
  { name: 'write.create-concurrent-spellings', run: createConcurrentSpellings },
  { name: 'write.role.ok-and-not-found', run: roleWritesAndMisses },
  { name: 'write.role.pair-compare', run: rolePairCompare },
  { name: 'write.role.last-admin', run: roleLastAdmin },
  { name: 'write.role.blocked-sole-holder', run: roleBlockedSoleHolder },
  { name: 'write.status.ok-and-not-found', run: statusWritesAndMisses },
  { name: 'write.status.pair-compare', run: statusPairCompare },
  { name: 'write.status.last-admin', run: statusLastAdmin },
  { name: 'write.status.blocked-sole-holder', run: statusBlockedSoleHolder },
  { name: 'write.concurrent.two-demotions-keep-an-admin', run: racingDemotions },
  { name: 'write.concurrent.two-blocks-keep-an-admin', run: racingBlocks },
  { name: 'write.concurrent.role-and-status-share-the-guard', run: roleAndStatusShareTheGuard },
  { name: 'write.concurrent.one-account-demoted-twice', run: sameAccountDemoted },
  { name: 'write.concurrent.one-account-blocked-twice', run: sameAccountBlocked },
  { name: 'write.concurrent.one-member-promoted-twice', run: memberPromotedTwice },
  { name: 'write.concurrent.one-account-unblocked-twice', run: accountUnblockedTwice },
  { name: 'write.concurrent.role-and-status-on-one-admin', run: roleAndStatusOnOneAdmin },
  { name: 'write.role.every-blocked-status', run: roleEveryBlockedStatus },
  { name: 'write.status.every-blocked-status', run: statusEveryBlockedStatus },
  { name: 'write.role.spelling-other-holder', run: roleOtherHolder },
  { name: 'write.status.spelling-written', run: statusWritten },
  { name: 'write.status.spelling-other-holder', run: statusOtherHolder }
]
