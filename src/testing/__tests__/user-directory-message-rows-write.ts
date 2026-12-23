/**
 * @fileoverview The message rows of the user directory kit's write cases.
 *
 * @layer Testing
 */

import {
  answeringOneLast,
  appliesButMisses,
  holdersAcrossTenants,
  refusesWhileOneAdmin,
  countsBlockedHolders,
  lastHolderFirst,
  crossTenant,
  emailAlwaysWritesUnverified,
  emailAppliesButMisses,
  emailAbsentIsUnverified,
  emailCrossTenant,
  emailEmptyIdWrites,
  emailHeldRoleWritesNothing,
  emailIgnoringExpected,
  emailIgnoringRole,
  emailRefusesHeldRole,
  emailStaleRoleWrites,
  emailNoopFlips,
  emailNoopIsAMiss,
  emailRacy,
  emailSecondMissIs,
  emailStaleWrites,
  emptyIdWrites,
  racy,
  roleIgnoring,
  emailOf,
  roleOf,
  secondMissIs,
  staleChangesRole,
  staleChangesStatus,
  staleStatusChangesRole,
  staleStatusChangesStatus,
  statusIgnoring,
  statusOf,
  withoutKey,
  type Row
} from './user-directory-mutations'

const E = 'write.email-verified'

const foreignTenantRows: Row[] = [
  {
    name: 'write.role.ok-and-not-found',
    why: 'a foreign write changes the account and answers not_found',
    message: "a role write must not change another tenant's account",
    mutate: appliesButMisses('role')
  },
  {
    name: 'write.status.ok-and-not-found',
    why: 'a foreign write changes the account and answers not_found',
    message: "a status write must not change another tenant's account",
    mutate: appliesButMisses('status')
  },
  {
    name: 'write.role.last-admin',
    why: 'an admin of another tenant counts as a holder',
    message:
      'demoting the only admin of the tenant outside a blocked status must answer last_admin, a blocked admin and an admin of another tenant do not count',
    mutate: holdersAcrossTenants('role')
  },
  {
    name: 'write.status.last-admin',
    why: 'an admin of another tenant counts as a holder',
    message:
      'blocking the only admin of the tenant outside a blocked status must answer last_admin, an admin of another tenant does not count',
    mutate: holdersAcrossTenants('status')
  },
  {
    name: 'write.role.last-admin',
    why: 'a non-holder is refused while one admin remains',
    message: 'a role write on an account that is not a holder is never last_admin',
    mutate: refusesWhileOneAdmin
  }
]

const roleRows: Row[] = [
  {
    name: 'write.role.ok-and-not-found',
    why: 'a match answers role_changed',
    message: 'a matching role write must answer ok',
    mutate: () => ({ updateRole: async () => 'role_changed' })
  },
  {
    name: 'write.role.ok-and-not-found',
    why: 'ok writes nothing',
    message: 'ok must have written the role',
    mutate: () => ({ updateRole: async () => 'ok' })
  },
  {
    name: 'write.role.ok-and-not-found',
    why: 'the account is not listed',
    message: 'list must return an account that was seeded',
    mutate: () => ({ list: async () => ({ items: [], nextCursor: null }) })
  },
  {
    name: 'write.role.ok-and-not-found',
    why: 'another tenant is reached',
    message: "a role write must not reach another tenant's account",
    mutate: crossTenant('role')
  },
  {
    name: 'write.role.ok-and-not-found',
    why: 'a missing account is not not_found',
    message: 'a role write on an account that does not exist must answer not_found',
    mutate: secondMissIs('role')
  },
  {
    name: 'write.role.pair-compare',
    why: 'the expected status is ignored',
    message: 'a role write whose expected status is stale must answer role_changed',
    mutate: roleIgnoring('expectedStatus')
  },
  {
    name: 'write.role.pair-compare',
    why: 'the expected role is ignored',
    message: 'a role write whose expected role is stale must answer role_changed',
    mutate: roleIgnoring('expectedRole')
  },
  {
    name: 'write.role.pair-compare',
    why: 'a stale write changes the role',
    message: 'a stale role write must not change the role',
    mutate: staleChangesRole
  },
  {
    name: 'write.role.pair-compare',
    why: 'a stale write changes the status',
    message: 'a stale role write must not change the status',
    mutate: staleChangesStatus('active')
  },
  {
    name: 'write.role.last-admin',
    why: 'the last admin is demoted',
    message:
      'demoting the only admin of the tenant outside a blocked status must answer last_admin, a blocked admin and an admin of another tenant do not count',
    mutate: (base) => ({
      updateRole: async (p) => await roleOf(base)(withoutKey(p, 'protectedRole'))
    })
  },
  {
    name: 'write.role.last-admin',
    why: 'a blocked admin counts as a holder',
    message:
      'demoting the only admin of the tenant outside a blocked status must answer last_admin, a blocked admin and an admin of another tenant do not count',
    mutate: countsBlockedHolders('role')
  },
  {
    name: 'write.role.last-admin',
    why: 'last_admin writes anyway',
    message: 'last_admin must write nothing',
    mutate: (base) => ({
      updateRole: async (p) => {
        const answer = await roleOf(base)(p)
        if (answer === 'last_admin') await roleOf(base)(withoutKey(p, 'protectedRole'))
        return answer
      }
    })
  },
  {
    name: 'write.role.last-admin',
    why: 'no protectedRole still refuses',
    message: 'without a protectedRole there is no last-holder check',
    mutate: (base) => ({
      updateRole: async (p) =>
        p.protectedRole === undefined ? 'last_admin' : await roleOf(base)(p)
    })
  }
]

const statusRows: Row[] = [
  {
    name: 'write.status.ok-and-not-found',
    why: 'a match answers status_changed',
    message: 'a matching status write must answer ok',
    mutate: () => ({ updateStatusGuarded: async () => 'status_changed' })
  },
  {
    name: 'write.status.ok-and-not-found',
    why: 'ok writes nothing',
    message: 'ok must have written the status',
    mutate: () => ({ updateStatusGuarded: async () => 'ok' })
  },
  {
    name: 'write.status.ok-and-not-found',
    why: 'another tenant is reached',
    message: "a status write must not reach another tenant's account",
    mutate: crossTenant('status')
  },
  {
    name: 'write.status.ok-and-not-found',
    why: 'a missing account is not not_found',
    message: 'a status write on an account that does not exist must answer not_found',
    mutate: secondMissIs('status')
  },
  {
    name: 'write.status.pair-compare',
    why: 'the expected status is ignored',
    message: 'a status write whose expected status is stale must answer status_changed',
    mutate: statusIgnoring('expectedStatus')
  },
  {
    name: 'write.status.pair-compare',
    why: 'the expected role is ignored',
    message: 'a status write whose expected role is stale must answer status_changed',
    mutate: statusIgnoring('expectedRole')
  },
  {
    name: 'write.status.pair-compare',
    why: 'a stale write changes the status',
    message: 'a stale status write must not change the status',
    mutate: staleStatusChangesStatus('suspended')
  },
  {
    name: 'write.status.pair-compare',
    why: 'a stale write changes the role',
    message: 'a stale status write must not change the role',
    mutate: staleStatusChangesRole
  },
  {
    name: 'write.status.last-admin',
    why: 'the last admin is blocked',
    message:
      'blocking the only admin of the tenant outside a blocked status must answer last_admin, an admin of another tenant does not count',
    mutate: (base) => ({
      updateStatusGuarded: async (p) => await statusOf(base)(withoutKey(p, 'protectedRole'))
    })
  },
  {
    name: 'write.status.last-admin',
    why: 'last_admin writes anyway',
    message: 'last_admin must write nothing',
    mutate: (base) => ({
      updateStatusGuarded: async (p) => {
        const answer = await statusOf(base)(p)
        if (answer === 'last_admin') await statusOf(base)(withoutKey(p, 'protectedRole'))
        return answer
      }
    })
  },
  {
    name: 'write.status.last-admin',
    why: 'a blocked admin counts as a holder',
    message:
      'blocking the only admin of the tenant outside a blocked status must answer last_admin, an admin of another tenant does not count',
    mutate: countsBlockedHolders('status')
  },
  {
    name: 'write.status.last-admin',
    why: 'a member is refused',
    message: 'blocking a non-admin is never the last admin',
    mutate: (base) => ({
      updateStatusGuarded: async (p) =>
        p.expectedRole === 'member' ? 'last_admin' : await statusOf(base)(p)
    })
  }
]

const PASSES = 'the case passed'

/** Conformant directories the kit must not fail on: its probes hold no assumption the port leaves open. */
const tolerated: Row[] = [
  ...(['role', 'status'] as const).flatMap((kind): Row[] => [
    {
      name: `write.${kind}.pair-compare`,
      why: 'the last holder is checked before the pair, so a stale write needs a second admin',
      message: PASSES,
      mutate: lastHolderFirst(kind)
    }
  ]),
  {
    name: `${E}.ok-and-not-found`,
    why: 'an empty id is writable, so the missing id must not be empty',
    message: PASSES,
    mutate: emailEmptyIdWrites
  },
  {
    name: `${E}.ok-and-not-found`,
    why: 'an absent account answers on the expected flag, so the missing id is written with a verified one',
    message: PASSES,
    mutate: emailAbsentIsUnverified
  },
  {
    name: 'write.role.ok-and-not-found',
    why: 'an empty id is writable, so the missing id must not be empty',
    message: PASSES,
    mutate: emptyIdWrites
  },
  {
    name: 'write.status.ok-and-not-found',
    why: 'an empty id is writable, so the missing id must not be empty',
    message: PASSES,
    mutate: emptyIdWrites
  }
]

const emailRows: Row[] = [
  {
    name: `${E}.ok-and-not-found`,
    why: 'a match answers email_verified_changed',
    message: 'a matching verified-flag write must answer ok',
    mutate: () => ({ updateEmailVerifiedGuarded: async () => 'email_verified_changed' })
  },
  {
    name: `${E}.ok-and-not-found`,
    why: 'ok writes nothing',
    message: 'ok must have written the verified flag',
    mutate: () => ({ updateEmailVerifiedGuarded: async () => 'ok' })
  },
  {
    name: `${E}.ok-and-not-found`,
    why: 'another tenant is reached',
    message: "a verified-flag write must not reach another tenant's account",
    mutate: emailCrossTenant
  },
  {
    name: `${E}.ok-and-not-found`,
    why: 'a foreign write changes the account and answers not_found',
    message: "a verified-flag write must not change another tenant's account",
    mutate: emailAppliesButMisses
  },
  {
    name: `${E}.ok-and-not-found`,
    why: 'a missing account is not not_found',
    message: 'a verified-flag write on an account that does not exist must answer not_found',
    mutate: emailSecondMissIs
  },
  {
    name: `${E}.compare`,
    why: 'the expected flag is ignored',
    message:
      'a verified-flag write whose expected flag is stale must answer email_verified_changed',
    mutate: emailIgnoringExpected
  },
  {
    name: `${E}.compare`,
    why: 'a stale write answers ok for an unverified account',
    message:
      'a verified-flag write expecting a verified account must answer email_verified_changed when it is not',
    mutate: (base) => ({
      updateEmailVerifiedGuarded: async (p) =>
        p.expectedEmailVerified ? 'ok' : await emailOf(base)(p)
    })
  },
  {
    name: `${E}.compare`,
    why: 'a stale write changes the flag',
    message: 'a stale verified-flag write must not change the flag',
    mutate: emailStaleWrites
  },
  {
    name: `${E}.compare`,
    why: 'a stale write verifies the account',
    message: 'a stale verified-flag write must not verify the account',
    mutate: (base) => ({
      updateEmailVerifiedGuarded: async (p) => {
        const answer = await emailOf(base)(p)
        if (answer === 'email_verified_changed' && p.expectedEmailVerified) {
          await emailOf(base)({ ...p, expectedEmailVerified: false, emailVerified: true })
        }
        return answer
      }
    })
  },
  {
    name: `${E}.role-compare`,
    why: 'the expected role is ignored',
    message: 'a verified-flag write whose expected role is stale must answer role_changed',
    mutate: emailIgnoringRole
  },
  {
    name: `${E}.role-compare`,
    why: 'a stale role write changes the flag',
    message: 'a verified-flag write whose expected role is stale must not change the flag',
    mutate: emailStaleRoleWrites
  },
  {
    name: `${E}.role-compare`,
    why: 'the role the account holds is refused',
    message: 'a verified-flag write on the role the account holds must answer ok',
    mutate: emailRefusesHeldRole
  },
  {
    name: `${E}.role-compare`,
    why: 'a write on the role the account holds changes nothing',
    message: 'a verified-flag write on the role the account holds must write the flag',
    mutate: emailHeldRoleWritesNothing
  },
  {
    name: `${E}.noop-and-raise`,
    why: 'a write of a verified flag the account already holds answers a miss',
    message: 'a verified-flag write that leaves a verified flag as it is must answer ok',
    mutate: emailNoopIsAMiss('email_verified_changed', true)
  },
  {
    name: `${E}.noop-and-raise`,
    why: 'a write of an unverified flag the account already holds answers a miss',
    message: 'a verified-flag write that leaves an unverified flag as it is must answer ok',
    mutate: emailNoopIsAMiss('not_found', false)
  },
  {
    name: `${E}.noop-and-raise`,
    why: 'a write of a verified flag the account holds flips it',
    message: 'a verified-flag write that leaves a verified flag as it is must not change it',
    mutate: emailNoopFlips(true)
  },
  {
    name: `${E}.noop-and-raise`,
    why: 'a write of an unverified flag the account holds flips it',
    message: 'a verified-flag write that leaves an unverified flag as it is must not change it',
    mutate: emailNoopFlips(false)
  },
  {
    name: `${E}.noop-and-raise`,
    why: 'ok always writes the account as unverified',
    message: 'ok must have written the verified flag toward verified',
    mutate: emailAlwaysWritesUnverified
  },
  {
    name: 'write.concurrent.two-verified-writes-one-wins',
    why: 'a write with no compare answers ok to both',
    message:
      'two verified-flag writes on one flag: one must apply and the other must answer email_verified_changed, got ok,ok',
    mutate: emailRacy
  }
]

const RACES: [string, string][] = [
  ['two demotions', 'write.concurrent.two-demotions-keep-an-admin'],
  ['two blocks', 'write.concurrent.two-blocks-keep-an-admin']
]

const raceRows: Row[] = RACES.flatMap(([what, name]): Row[] => [
  {
    name,
    why: 'both writes read before either writes',
    message: `${what}: one write must apply and the other must answer last_admin, got ok,ok`,
    mutate: racy
  },
  {
    name,
    why: 'two admins are gone',
    message: `${what}: exactly one admin must remain`,
    mutate: answeringOneLast
  }
])

/** The rows of the write cases: the ways a directory can break an assertion, then the conformant ones the kit must pass. */
export const writeRows: readonly Row[] = [
  ...foreignTenantRows,
  ...roleRows,
  ...statusRows,
  ...emailRows,
  ...raceRows,
  ...tolerated
]
