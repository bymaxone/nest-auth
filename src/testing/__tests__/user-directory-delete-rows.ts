/**
 * @fileoverview Directories that each break one rule of the guarded removal, and the message rows
 * that pin the failure each one causes. Spec-only data.
 *
 * @layer Testing
 */

import type { Base, Mutation, Row } from './user-directory-mutations'
import { withoutKey } from './user-directory-mutations'

type Delete = NonNullable<Base['deleteGuarded']>

const deleteOf = (base: Base): Delete => base.deleteGuarded as Delete

const OK = 'write.delete.ok-and-not-found'
const LAST = 'write.delete.last-admin'
const STALE = 'write.delete.stale-expected-role'
const LAST_MESSAGE =
  'removing the only admin of the tenant outside a blocked status must answer last_admin, a blocked admin and an admin of another tenant do not count'

/** The role and status a tenant's account holds, read through the correct directory. */
async function rowOf(
  base: Base,
  tenantId: string,
  userId: string
): Promise<{ role: string; status: string } | undefined> {
  return (await base.list({ tenantId, limit: 100 })).items.find((r) => r.id === userId)
}

/** A removal that reaches the account in another tenant the case seeded in, when its own has none. */
const crossTenant =
  (applyButMiss: boolean): Mutation =>
  (base, tenants) => ({
    deleteGuarded: async (p) => {
      const first = await deleteOf(base)(p)
      if (first !== 'not_found') return first
      for (const tenantId of tenants()) {
        const answer = await deleteOf(base)({ ...p, tenantId })
        if (!applyButMiss && answer !== 'not_found') return answer
      }
      return first
    }
  })

/** A removal that answers `ok` for the second account that is not there. */
const secondMissIsOk: Mutation = (base) => {
  let misses = 0
  return {
    deleteGuarded: async (p) => {
      const answer = await deleteOf(base)(p)
      if (answer !== 'not_found') return answer
      misses += 1
      return misses === 2 ? 'ok' : answer
    }
  }
}

/** A removal that decides the last-holder check on a role guard it drops, so it never refuses. */
const unguarded =
  (key: 'protectedRole' | 'blockedStatuses'): Mutation =>
  (base) => ({ deleteGuarded: async (p) => await deleteOf(base)(withoutKey(p, key)) })

/** A removal that refuses, and removes the account all the same. */
const refusesAndRemoves: Mutation = (base) => ({
  deleteGuarded: async (p) => {
    const answer = await deleteOf(base)(p)
    if (answer === 'last_admin') await deleteOf(base)(withoutKey(p, 'protectedRole'))
    return answer
  }
})

/** A removal that counts the admins of every tenant the case seeded in. */
const holdersAcrossTenants: Mutation = (base, tenants) => ({
  deleteGuarded: async (p) => {
    if (p.protectedRole === undefined) return await deleteOf(base)(p)
    const pages = await Promise.all(
      tenants().map(
        async (tenantId) =>
          await base.list({ tenantId, roles: [p.protectedRole as string], limit: 100 })
      )
    )
    const others = pages
      .flatMap((page) => page.items)
      .some((r) => r.id !== p.userId && r.status !== 'suspended')
    return await deleteOf(base)(others ? withoutKey(p, 'protectedRole') : p)
  }
})

/** A removal that refuses a blocked holder as if it were an active one. */
const refusesBlockedHolder: Mutation = (base) => ({
  deleteGuarded: async (p) => {
    const row = await rowOf(base, p.tenantId, p.userId)
    const holds = row?.role === p.protectedRole && row?.status === 'suspended'
    return holds ? 'last_admin' : await deleteOf(base)(p)
  }
})

/** A removal that refuses while the tenant has one admin, whoever the account is. */
const refusesWhileOneAdmin: Mutation = (base) => ({
  deleteGuarded: async (p) => {
    if (p.protectedRole === undefined) return await deleteOf(base)(p)
    const admins = (await base.list({ tenantId: p.tenantId, roles: [p.protectedRole], limit: 100 }))
      .items
    return admins.length === 1 ? 'last_admin' : await deleteOf(base)(p)
  }
})

/** A removal that refuses the admin role itself once there is no protectedRole to check. */
const refusesWithoutProtectedRole: Mutation = (base) => ({
  deleteGuarded: async (p) => {
    const row = await rowOf(base, p.tenantId, p.userId)
    return p.protectedRole === undefined && row?.role === 'admin'
      ? 'last_admin'
      : await deleteOf(base)(p)
  }
})

/** A removal that checks the holders first and removes after yielding, so two concurrent ones both pass. */
const racy: Mutation = (base) => ({
  deleteGuarded: async (p) => {
    const row = await rowOf(base, p.tenantId, p.userId)
    const others =
      p.protectedRole === undefined
        ? 1
        : (
            await base.list({ tenantId: p.tenantId, roles: [p.protectedRole], limit: 100 })
          ).items.filter((r) => r.id !== p.userId && r.status !== 'suspended').length
    await Promise.resolve()
    if (row !== undefined && row.role === p.protectedRole && others === 0) return 'last_admin'
    return await deleteOf(base)(withoutKey(p, 'protectedRole'))
  }
})

/** Both removals land and the first answers `ok`, the second `last_admin`. */
const answeringOneLast: Mutation = (base) => {
  let started = 0
  return {
    deleteGuarded: async (p) => {
      await deleteOf(base)(withoutKey(p, 'protectedRole'))
      started += 1
      return started % 2 === 1 ? 'ok' : 'last_admin'
    }
  }
}

/** A removal that decides on the role the account holds now and not on the one it was handed. */
const ignoresExpectedRole: Mutation = (base) => ({
  deleteGuarded: async (p) => {
    const row = await rowOf(base, p.tenantId, p.userId)
    return await deleteOf(base)({ ...p, expectedRole: row?.role ?? p.expectedRole })
  }
})

/** A removal that answers `role_changed` for a stale role, and removes the account all the same. */
const staleRemoves: Mutation = (base) => ({
  deleteGuarded: async (p) => {
    const row = await rowOf(base, p.tenantId, p.userId)
    const answer = await deleteOf(base)({ ...p, expectedRole: row?.role ?? p.expectedRole })
    return row !== undefined && row.role !== p.expectedRole ? 'role_changed' : answer
  }
})

/** A removal that answers `role_changed` for a stale role, and removes the account when it holds the protected role. */
const staleRemovesProtected: Mutation = (base) => ({
  deleteGuarded: async (p) => {
    const row = await rowOf(base, p.tenantId, p.userId)
    if (row === undefined || row.role === p.expectedRole) return await deleteOf(base)(p)
    if (row.role === p.protectedRole) {
      await deleteOf(base)({ ...withoutKey(p, 'protectedRole'), expectedRole: row.role })
    }
    return 'role_changed'
  }
})

/** A removal that checks the last holder before the expected role. */
const lastHolderFirst: Mutation = (base) => ({
  deleteGuarded: async (p) => {
    const row = await rowOf(base, p.tenantId, p.userId)
    if (row?.role !== p.protectedRole || p.protectedRole === undefined) {
      return await deleteOf(base)(p)
    }
    const holders = await base.list({ tenantId: p.tenantId, roles: [p.protectedRole], limit: 100 })
    return holders.items.length === 1 ? 'last_admin' : await deleteOf(base)(p)
  }
})

/** The rows of the guarded removal. */
export const deleteRows: readonly Row[] = [
  {
    name: OK,
    why: 'a match answers not_found',
    message: 'a removal must answer ok',
    mutate: () => ({ deleteGuarded: async () => 'not_found' })
  },
  {
    name: OK,
    why: 'ok removes nothing',
    message: 'ok must have removed the account',
    mutate: () => ({ deleteGuarded: async () => 'ok' })
  },
  {
    name: OK,
    why: 'another tenant is reached',
    message: "a removal must not reach another tenant's account",
    mutate: crossTenant(false)
  },
  {
    name: OK,
    why: 'a foreign removal removes the account and answers not_found',
    message: "a removal must not remove another tenant's account",
    mutate: crossTenant(true)
  },
  {
    name: OK,
    why: 'an account that is gone is not not_found',
    message: 'a removal of an account that is already gone must answer not_found',
    mutate: secondMissIsOk
  },
  {
    name: LAST,
    why: 'the last admin is removed',
    message: LAST_MESSAGE,
    mutate: unguarded('protectedRole')
  },
  {
    name: LAST,
    why: 'a blocked admin counts as a holder',
    message: LAST_MESSAGE,
    mutate: unguarded('blockedStatuses')
  },
  {
    name: LAST,
    why: 'an admin of another tenant counts as a holder',
    message: LAST_MESSAGE,
    mutate: holdersAcrossTenants
  },
  {
    name: LAST,
    why: 'last_admin removes anyway',
    message: 'last_admin must remove nothing',
    mutate: refusesAndRemoves
  },
  {
    name: LAST,
    why: 'no protectedRole still refuses',
    message: 'without a protectedRole there is no last-holder check',
    mutate: refusesWithoutProtectedRole
  },
  {
    name: 'write.delete.blocked-admin',
    why: 'the only admin, blocked, is refused',
    message: 'removing a blocked admin is never the last admin',
    mutate: refusesBlockedHolder
  },
  {
    name: 'write.delete.member-beside-admin',
    why: 'a non-holder is refused while one admin remains',
    message: 'removing an account that is not a holder is never last_admin',
    mutate: refusesWhileOneAdmin
  },
  {
    name: STALE,
    why: 'a stale expected role is ignored',
    message: 'a removal whose expected role is stale must answer role_changed, got ok',
    mutate: ignoresExpectedRole
  },
  {
    name: STALE,
    why: 'role_changed removes anyway',
    message: 'a stale removal must remove nothing',
    mutate: staleRemoves
  },
  {
    name: STALE,
    why: 'role_changed removes the only admin anyway',
    message: 'a stale removal of the only admin must remove nothing',
    mutate: staleRemovesProtected
  },
  {
    name: STALE,
    why: 'the last holder is checked before the expected role',
    message:
      'a stale expected role must answer role_changed before the last-holder check, got last_admin',
    mutate: lastHolderFirst
  },
  {
    name: 'write.concurrent.two-removals-keep-an-admin',
    why: 'both removals pass the check',
    message: 'two removals: one must apply and the other must answer last_admin, got ok,ok',
    mutate: racy
  },
  {
    name: 'write.concurrent.two-removals-keep-an-admin',
    why: 'both removals land, one answers last_admin',
    message: 'two removals: exactly one admin must remain',
    mutate: answeringOneLast
  }
]
