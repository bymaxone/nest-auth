/**
 * @fileoverview Directories that each break exactly one rule of the user directory port, built
 * over a correct store. Spec-only data for the kit's message rows.
 *
 * @layer Testing
 */

import type {
  IUserDirectoryRepository,
  ListUsersParams,
  UserDirectoryCounts,
  UserDirectoryPage
} from '../../server/interfaces/user-directory-repository.interface'
import type { SafeAuthUser } from '../../server/interfaces/user-repository.interface'
import type { UserDirectorySeed } from '../user-directory-conformance.types'

/** The correct directory a row breaks one method of. */
export type Base = IUserDirectoryRepository
/** The optional role write of the port, present on the directory the rows start from. */
export type Role = NonNullable<Base['updateRole']>
/** The optional guarded status write of the port, present on the directory the rows start from. */
export type Status = NonNullable<Base['updateStatusGuarded']>

/** The accounts the case seeded, by the id the store gave each. */
export type Seeded = () => ReadonlyMap<string, UserDirectorySeed>

/** What a row changes: the methods it replaces, given the correct directory, the tenants seen and the seeds. */
export type Mutation = (base: Base, tenants: () => string[], seeded: Seeded) => Partial<Base>

/** One broken directory, the case it must fail, why, and the exact failure message. */
export interface Row {
  readonly name: string
  readonly why: string
  readonly message: string
  readonly mutate: Mutation
}

/** The optional guarded verified-flag write of the port, present on the directory the rows start from. */
export type Email = NonNullable<Base['updateEmailVerifiedGuarded']>

/** The role write of a directory that is known to implement it. */
export const roleOf = (base: Base): Role => base.updateRole as Role
/** The guarded status write of a directory that is known to implement it. */
export const statusOf = (base: Base): Status => base.updateStatusGuarded as Status

/** The guarded verified-flag write of a directory that is known to implement it. */
export const emailOf = (base: Base): Email => base.updateEmailVerifiedGuarded as Email

/** The same value with one key removed, typed as the value without it. */
export const withoutKey = <T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> => {
  const { [key]: _dropped, ...rest } = value
  return rest
}

/** The row an account holds now, read through the correct directory. */
export async function current(base: Base, tenantId: string, userId: string): Promise<SafeAuthUser> {
  const found = (await base.list({ tenantId, limit: 100 })).items.find((r) => r.id === userId)
  if (found === undefined) throw new Error('no such row')
  return found
}

/** A list whose page is changed after the correct directory answers. */
export const afterList =
  (change: (page: UserDirectoryPage, p: ListUsersParams) => UserDirectoryPage): Mutation =>
  (base) => ({ list: async (p) => change(await base.list(p), p) })

/** A list over every tenant the case has seeded in, the tenant filter being ignored. */
export const acrossTenants: Mutation = (base, tenants) => ({
  list: async (p) => ({
    items: (
      await Promise.all(tenants().map(async (t) => await base.list({ ...p, tenantId: t })))
    ).flatMap((page) => page.items),
    nextCursor: null
  })
})

/** A list that ignores one filter. */
export const ignoring =
  (key: 'statuses' | 'roles' | 'emailVerified' | 'mfaEnabled' | 'query'): Mutation =>
  (base) => ({ list: async (p) => await base.list(withoutKey(p, key)) })

/** A list whose text filter looks at one field only. */
export const queryOn =
  (field: 'name' | 'email'): Mutation =>
  (base) => ({
    list: async (p) => {
      const page = await base.list(withoutKey(p, 'query'))
      const needle = p.query?.toLowerCase()
      return {
        ...page,
        items: page.items.filter(
          (r) => needle === undefined || r[field].toLowerCase().includes(needle)
        )
      }
    }
  })

/** A list that pages by offset over its own order, so a tie is broken as the row says. */
export const pagedBy =
  (compare: (a: SafeAuthUser, b: SafeAuthUser) => number): Mutation =>
  (base) => ({
    list: async (p) => {
      const all = (await base.list({ ...withoutKey(p, 'cursor'), limit: 100 })).items.sort(compare)
      const from = p.cursor === undefined ? 0 : Number(p.cursor)
      const items = all.slice(from, from + p.limit)
      return {
        items,
        nextCursor: from + items.length < all.length ? String(from + items.length) : null
      }
    }
  })

/** A count whose answer is changed after the correct directory answers. */
export const afterCount =
  (change: (c: UserDirectoryCounts) => UserDirectoryCounts): Mutation =>
  (base) => ({ count: async (p) => change(await base.count(p)) })

/** A role write judged on the role and status the account holds now, for the fields named. */
export const roleIgnoring =
  (field: 'expectedRole' | 'expectedStatus'): Mutation =>
  (base) => ({
    updateRole: async (p) => {
      const row = await current(base, p.tenantId, p.userId)
      return await roleOf(base)({ ...p, [field]: field === 'expectedRole' ? row.role : row.status })
    }
  })

/** A status write judged on the status and role the account holds now, for the field named. */
export const statusIgnoring =
  (field: 'expectedRole' | 'expectedStatus'): Mutation =>
  (base) => ({
    updateStatusGuarded: async (p) => {
      const row = await current(base, p.tenantId, p.userId)
      return await statusOf(base)({
        ...p,
        [field]: field === 'expectedRole' ? row.role : row.status
      })
    }
  })

/** A stale write that answers as it should and still changes the role. */
export const staleChangesRole: Mutation = (base) => {
  let stale = 0
  return {
    updateRole: async (p) => {
      const answer = await roleOf(base)(p)
      if (answer !== 'role_changed') return answer
      stale += 1
      if (stale < 2) return answer
      const row = await current(base, p.tenantId, p.userId)
      await roleOf(base)({
        ...withoutKey(p, 'protectedRole'),
        expectedRole: row.role,
        expectedStatus: row.status
      })
      return answer
    }
  }
}

/** A stale write that answers as it should and still changes the status. */
export const staleChangesStatus =
  (to: string): Mutation =>
  (base) => ({
    updateRole: async (p) => {
      const answer = await roleOf(base)(p)
      if (answer !== 'role_changed') return answer
      const row = await current(base, p.tenantId, p.userId)
      await statusOf(base)({
        tenantId: p.tenantId,
        userId: p.userId,
        expectedStatus: row.status,
        expectedRole: row.role,
        status: to
      })
      return answer
    }
  })

/** A status write that answers as it should and still changes the role. */
export const staleStatusChangesRole: Mutation = (base) => {
  let stale = 0
  return {
    updateStatusGuarded: async (p) => {
      const answer = await statusOf(base)(p)
      if (answer !== 'status_changed') return answer
      stale += 1
      if (stale < 2) return answer
      const row = await current(base, p.tenantId, p.userId)
      await roleOf(base)({
        tenantId: p.tenantId,
        userId: p.userId,
        expectedRole: row.role,
        expectedStatus: row.status,
        role: 'member'
      })
      return answer
    }
  }
}

/** A status write that answers as it should and still changes the status. */
export const staleStatusChangesStatus =
  (to: string): Mutation =>
  (base) => ({
    updateStatusGuarded: async (p) => {
      const answer = await statusOf(base)(p)
      if (answer !== 'status_changed') return answer
      const row = await current(base, p.tenantId, p.userId)
      await statusOf(base)({
        ...withoutKey(p, 'protectedRole'),
        expectedStatus: row.status,
        expectedRole: row.role,
        status: to
      })
      return answer
    }
  })

/** A write that finds the account in another tenant, when its own tenant has none. */
export const crossTenant =
  (kind: 'role' | 'status'): Mutation =>
  (base, tenants) => {
    const write = async (p: Parameters<Role>[0] & Parameters<Status>[0]): Promise<string> => {
      const call = kind === 'role' ? roleOf(base) : statusOf(base)
      const first = await call(p)
      if (first !== 'not_found') return first
      for (const tenantId of tenants()) {
        const answer = await call({ ...p, tenantId })
        if (answer !== 'not_found') return answer
      }
      return first
    }
    return kind === 'role'
      ? { updateRole: write as Role }
      : { updateStatusGuarded: write as Status }
  }

/** A write that answers `role_changed`/`status_changed` for the second miss of a case. */
export const secondMissIs =
  (kind: 'role' | 'status'): Mutation =>
  (base) => {
    let misses = 0
    const answer = (got: string, other: string): string => {
      if (got !== 'not_found') return got
      misses += 1
      return misses === 2 ? other : got
    }
    return kind === 'role'
      ? { updateRole: async (p) => answer(await roleOf(base)(p), 'role_changed') as 'ok' }
      : {
          updateStatusGuarded: async (p) =>
            answer(await statusOf(base)(p), 'status_changed') as 'ok'
        }
  }

/** A last-holder check that counts every other holder of the role, blocked or not. */
export const countsBlockedHolders =
  (kind: 'role' | 'status'): Mutation =>
  (base) => {
    const others = async (p: {
      tenantId: string
      userId: string
      protectedRole?: string
    }): Promise<number> =>
      (
        await base.list({
          tenantId: p.tenantId,
          roles: p.protectedRole === undefined ? [] : [p.protectedRole],
          limit: 100
        })
      ).items.filter((r) => r.id !== p.userId).length
    return kind === 'role'
      ? {
          updateRole: async (p) =>
            (await others(p)) === 0
              ? 'last_admin'
              : await roleOf(base)(withoutKey(p, 'protectedRole'))
        }
      : {
          updateStatusGuarded: async (p) =>
            (await others(p)) === 0
              ? 'last_admin'
              : await statusOf(base)(withoutKey(p, 'protectedRole'))
        }
  }

/** Both guards read the holders, then both write: the interleaving a transaction forbids. */
export const racy: Mutation = (base) => {
  const others = async (p: {
    tenantId: string
    userId: string
    protectedRole?: string
  }): Promise<number> =>
    (
      await base.list({
        tenantId: p.tenantId,
        roles: p.protectedRole === undefined ? [] : [p.protectedRole],
        limit: 100
      })
    ).items.filter((r) => r.status !== 'suspended' && r.id !== p.userId).length
  return {
    updateRole: async (p) => {
      const left = await others(p)
      await Promise.resolve()
      return left === 0 ? 'last_admin' : await roleOf(base)(withoutKey(p, 'protectedRole'))
    },
    updateStatusGuarded: async (p) => {
      const left = await others(p)
      await Promise.resolve()
      return left === 0 ? 'last_admin' : await statusOf(base)(withoutKey(p, 'protectedRole'))
    }
  }
}

/** Both writes land unguarded, the first one answered `ok` and the second `last_admin`. */
export const answeringOneLast: Mutation = (base) => {
  let started = 0
  const turn = (): 'ok' | 'last_admin' => ((started += 1) % 2 === 1 ? 'ok' : 'last_admin')
  return {
    updateRole: async (p) => {
      await roleOf(base)(withoutKey(p, 'protectedRole'))
      return turn()
    },
    updateStatusGuarded: async (p) => {
      await statusOf(base)(withoutKey(p, 'protectedRole'))
      return turn()
    }
  }
}

/** A directory that refuses the only holder of the protected role before it compares the expected pair. */
export const lastHolderFirst =
  (kind: 'role' | 'status'): Mutation =>
  (base) => {
    const refuses = async (p: {
      tenantId: string
      userId: string
      protectedRole?: string | undefined
    }): Promise<boolean> => {
      if (p.protectedRole === undefined) return false
      const rows = (await base.list({ tenantId: p.tenantId, limit: 100 })).items
      const target = rows.find((r) => r.id === p.userId)
      return (
        target?.role === p.protectedRole &&
        !rows.some((r) => r.id !== p.userId && r.role === p.protectedRole)
      )
    }
    return kind === 'role'
      ? {
          updateRole: async (p) => ((await refuses(p)) ? 'last_admin' : await roleOf(base)(p))
        }
      : {
          updateStatusGuarded: async (p) =>
            (await refuses(p)) ? 'last_admin' : await statusOf(base)(p)
        }
  }

/** A directory that treats an empty account id as one it can write. */
export const emptyIdWrites: Mutation = (base) => ({
  updateRole: async (p) => (p.userId === '' ? 'ok' : await roleOf(base)(p)),
  updateStatusGuarded: async (p) => (p.userId === '' ? 'ok' : await statusOf(base)(p))
})

/** A directory that resumes from the position of a cursor minted for another tenant. */
export const honorsForeignCursor: Mutation = (base) => ({
  list: async (p) => {
    if (p.cursor === undefined) return await base.list(p)
    try {
      const [, at, id, rowTenantId] = JSON.parse(Buffer.from(p.cursor, 'base64url').toString()) as [
        string,
        number,
        string,
        string
      ]
      const cursor = Buffer.from(JSON.stringify([p.tenantId, at, id, rowTenantId])).toString(
        'base64url'
      )
      return await base.list({ ...p, cursor })
    } catch {
      return await base.list(p)
    }
  }
})

/** A directory whose cursor skips the rows tied with the last row of the previous page. */
export const dropsTiesAfterCursor: Mutation = (base) => {
  let lastAt: number | undefined
  return {
    list: async (p) => {
      const page = await base.list(p)
      const skipped = p.cursor === undefined ? undefined : lastAt
      lastAt = page.items.at(-1)?.createdAt.getTime() ?? lastAt
      return {
        ...page,
        items: page.items.filter((r) => r.createdAt.getTime() !== skipped)
      }
    }
  }
}

type Across = NonNullable<Base['listAcrossTenants']>
type AcrossCount = NonNullable<Base['countAcrossTenants']>

/** The row as a store that returns what it holds would: the secrets that were seeded come back. */
const rawRow = (row: SafeAuthUser, seeded: Seeded): SafeAuthUser => {
  const { passwordHash, mfaSecret, mfaRecoveryCodes } = seeded().get(row.id) ?? {}
  return {
    ...row,
    ...(passwordHash === undefined ? {} : { passwordHash }),
    ...(mfaSecret === undefined ? {} : { mfaSecret }),
    ...(mfaRecoveryCodes === undefined ? {} : { mfaRecoveryCodes })
  }
}

/** A cursor in the form the reference store mints for a tenant's list. */
const encodeCursorLike = (tenantId: string, row: SafeAuthUser): string =>
  Buffer.from(JSON.stringify([tenantId, row.createdAt.getTime(), row.id, row.tenantId])).toString(
    'base64url'
  )

const mapPage = (
  page: UserDirectoryPage,
  change: (row: SafeAuthUser) => SafeAuthUser
): UserDirectoryPage => ({ ...page, items: page.items.map(change) })

/** A list and an across-tenants list that return the secrets that were seeded, as raw rows do. */
export const rawRows: Mutation = (base, _tenants, seeded) => ({
  list: async (p) => mapPage(await base.list(p), (r) => rawRow(r, seeded)),
  listAcrossTenants: async (p) =>
    mapPage(await (base.listAcrossTenants as Across)(p), (r) => rawRow(r, seeded))
})

/** The seeded value of a secret field, as a string a safe field can carry. */
const secretValue = (
  seed: UserDirectorySeed | undefined,
  field: SecretField
): string | undefined =>
  field === 'mfaRecoveryCodes' ? seed?.mfaRecoveryCodes?.[0] : seed?.[field]?.toString()

/** The fields of a seed that hold a secret. */
export type SecretField = 'passwordHash' | 'mfaSecret' | 'mfaRecoveryCodes'

/** A list and an across-tenants list whose first row puts a seeded secret into a safe field. */
export const secretInName =
  (field: SecretField): Mutation =>
  (base, _tenants, seeded) => {
    const hide = (page: UserDirectoryPage): UserDirectoryPage => ({
      ...page,
      items: page.items.map((r, at) =>
        at === 0 ? { ...r, name: secretValue(seeded().get(r.id), field) ?? r.name } : r
      )
    })
    return {
      list: async (p) => hide(await base.list(p)),
      listAcrossTenants: async (p) => hide(await (base.listAcrossTenants as Across)(p))
    }
  }

/** An across-tenants list whose page is changed after the correct directory answers. */
export const afterAcross =
  (change: (page: UserDirectoryPage, p: Parameters<Across>[0]) => UserDirectoryPage): Mutation =>
  (base) => ({
    listAcrossTenants: async (p) => change(await (base.listAcrossTenants as Across)(p), p)
  })

/** An across-tenants list that ignores `tenantIds`. */
export const acrossIgnoringTenantIds: Mutation = (base) => ({
  listAcrossTenants: async (p) =>
    await (base.listAcrossTenants as Across)(withoutKey(p, 'tenantIds'))
})

/** An across-tenants count whose answer is changed after the correct directory answers. */
export const afterAcrossCount =
  (change: (c: Awaited<ReturnType<AcrossCount>>) => Awaited<ReturnType<AcrossCount>>): Mutation =>
  (base) => ({
    countAcrossTenants: async (p) => change(await (base.countAcrossTenants as AcrossCount)(p))
  })

/** A list whose last page answers a cursor, minted the way the store mints them, when it fills the limit. */
export const fullPageAnswersCursor: Mutation = (base) => ({
  list: async (p) => {
    const page = await base.list(p)
    const last = page.items.at(-1)
    if (page.nextCursor !== null || page.items.length !== p.limit || last === undefined) return page
    const at = last.createdAt.getTime()
    return {
      ...page,
      nextCursor: encodeCursorLike(p.tenantId, last)
    }
  }
})

/** A list that gives a limit of 1 two rows, and one of 100 only two. */
export const limitsMisread =
  (which: 'one' | 'hundred'): Mutation =>
  (base) => ({
    list: async (p) =>
      await base.list({
        ...p,
        limit: which === 'one' ? (p.limit === 1 ? 2 : p.limit) : Math.min(p.limit, 2)
      })
  })

/** A list that answers one row and no cursor for a limit of 1. */
export const limitOneNoCursor: Mutation = (base) => ({
  list: async (p) => {
    const page = await base.list(p)
    return p.limit === 1 ? { ...page, nextCursor: null } : page
  }
})

/** A list that answers a cursor for a limit of 100 although fewer accounts exist. */
export const limitHundredCursor: Mutation = (base) => ({
  list: async (p) => {
    const page = await base.list(p)
    const last = page.items.at(-1)
    if (p.limit !== 100 || last === undefined) return page
    return { ...page, nextCursor: encodeCursorLike(p.tenantId, last) }
  }
})

/** A list that answers one row and a cursor for a limit of 1, then nothing after it. */
export const limitOneStops: Mutation = (base) => ({
  list: async (p) =>
    p.limit === 1 && p.cursor !== undefined ? { items: [], nextCursor: null } : await base.list(p)
})

/** A last-holder check that counts the holders of every tenant seen. */
export const holdersAcrossTenants =
  (kind: 'role' | 'status'): Mutation =>
  (base, tenants) => {
    const refuses = async (p: {
      tenantId: string
      userId: string
      protectedRole?: string | undefined
    }): Promise<boolean> => {
      if (p.protectedRole === undefined) return false
      const pages = await Promise.all(
        tenants().map(
          async (tenantId) =>
            await base.list({ tenantId, roles: [p.protectedRole as string], limit: 100 })
        )
      )
      return !pages
        .flatMap((page) => page.items)
        .some((r) => r.id !== p.userId && r.status !== 'suspended')
    }
    return kind === 'role'
      ? {
          updateRole: async (p) =>
            (await refuses(p)) ? 'last_admin' : await roleOf(base)(withoutKey(p, 'protectedRole'))
        }
      : {
          updateStatusGuarded: async (p) =>
            (await refuses(p)) ? 'last_admin' : await statusOf(base)(withoutKey(p, 'protectedRole'))
        }
  }

/** A role write that refuses every guarded write while the tenant has one admin outside a blocked status. */
export const refusesWhileOneAdmin: Mutation = (base) => ({
  updateRole: async (p) => {
    const admins = (
      await base.list({ tenantId: p.tenantId, roles: [p.protectedRole ?? ''], limit: 100 })
    ).items.filter((r) => r.status !== 'suspended')
    return p.protectedRole !== undefined && admins.length <= 1
      ? 'last_admin'
      : await roleOf(base)(p)
  }
})

/** A write that finds the account in another tenant, applies it, and answers `not_found`. */
export const appliesButMisses =
  (kind: 'role' | 'status'): Mutation =>
  (base, tenants) => {
    const write = async (p: Parameters<Role>[0] & Parameters<Status>[0]): Promise<string> => {
      const call = kind === 'role' ? roleOf(base) : statusOf(base)
      const first = await call(p)
      if (first !== 'not_found') return first
      for (const tenantId of tenants()) await call({ ...p, tenantId })
      return first
    }
    return kind === 'role'
      ? { updateRole: write as Role }
      : { updateStatusGuarded: write as Status }
  }

/** A verified-flag write that changes the account in `tenants` the case did not name, when its own has none. */
export const emailAppliesButMisses: Mutation = (base, tenants) => ({
  updateEmailVerifiedGuarded: async (p) => {
    const first = await emailOf(base)(p)
    if (first !== 'not_found') return first
    for (const tenantId of tenants()) await emailOf(base)({ ...p, tenantId })
    return first
  }
})

/** A verified-flag write that finds the account in another tenant. */
export const emailCrossTenant: Mutation = (base, tenants) => ({
  updateEmailVerifiedGuarded: async (p) => {
    const first = await emailOf(base)(p)
    if (first !== 'not_found') return first
    for (const tenantId of tenants()) {
      const answer = await emailOf(base)({ ...p, tenantId })
      if (answer !== 'not_found') return answer
    }
    return first
  }
})

/** A verified-flag write judged on the flag the account holds now, never on the one expected. */
export const emailIgnoringExpected: Mutation = (base) => ({
  updateEmailVerifiedGuarded: async (p) => {
    const row = await current(base, p.tenantId, p.userId)
    return await emailOf(base)({ ...p, expectedEmailVerified: row.emailVerified })
  }
})

/** A verified-flag write judged on the role the account holds now, never on the one expected. */
export const emailIgnoringRole: Mutation = (base) => ({
  updateEmailVerifiedGuarded: async (p) => {
    const row = await current(base, p.tenantId, p.userId)
    return await emailOf(base)({ ...p, expectedRole: row.role })
  }
})

/** A verified-flag write that answers role_changed for the role the account holds, and writes nothing. */
export const emailRefusesHeldRole: Mutation = (base) => ({
  updateEmailVerifiedGuarded: async (p) => {
    const row = await current(base, p.tenantId, p.userId)
    if (p.expectedRole === row.role) return 'role_changed'
    return await emailOf(base)(p)
  }
})

/** A verified-flag write that answers ok for the role the account holds and writes nothing. */
export const emailHeldRoleWritesNothing: Mutation = (base) => ({
  updateEmailVerifiedGuarded: async (p) => {
    const row = await current(base, p.tenantId, p.userId)
    if (p.expectedRole === row.role) return 'ok'
    return await emailOf(base)(p)
  }
})

/** A verified-flag write that answers role_changed for a stale role and writes the flag anyway. */
export const emailStaleRoleWrites: Mutation = (base) => ({
  updateEmailVerifiedGuarded: async (p) => {
    const answer = await emailOf(base)(p)
    if (answer !== 'role_changed') return answer
    const row = await current(base, p.tenantId, p.userId)
    await emailOf(base)({ ...p, expectedRole: row.role })
    return answer
  }
})

/** A verified-flag write that answers email_verified_changed for a stale flag and writes it anyway. */
export const emailStaleWrites: Mutation = (base) => ({
  updateEmailVerifiedGuarded: async (p) => {
    const answer = await emailOf(base)(p)
    if (answer !== 'email_verified_changed') return answer
    const row = await current(base, p.tenantId, p.userId)
    await emailOf(base)({ ...p, expectedEmailVerified: row.emailVerified })
    return answer
  }
})

/** A verified-flag write that answers `email_verified_changed` for the second miss of a case. */
export const emailSecondMissIs: Mutation = (base) => {
  let misses = 0
  return {
    updateEmailVerifiedGuarded: async (p) => {
      const answer = await emailOf(base)(p)
      if (answer !== 'not_found') return answer
      misses += 1
      return misses === 2 ? 'email_verified_changed' : answer
    }
  }
}

/** A verified-flag write with no compare: it writes whatever flag the account holds and answers ok. */
export const emailRacy: Mutation = (base) => ({
  updateEmailVerifiedGuarded: async (p) => {
    const first = await emailOf(base)(p)
    if (first !== 'email_verified_changed') return first
    return await emailOf(base)({ ...p, expectedEmailVerified: !p.expectedEmailVerified })
  }
})

/** A verified-flag write that reads a write of the flag it already holds as a miss, as a row count of 0 does. */
export const emailNoopIsAMiss =
  (answer: 'email_verified_changed' | 'not_found', held: boolean): Mutation =>
  (base) => ({
    updateEmailVerifiedGuarded: async (p) =>
      p.expectedEmailVerified === p.emailVerified && p.emailVerified === held
        ? answer
        : await emailOf(base)(p)
  })

/** A verified-flag write that answers ok for the `held` flag it already holds and then flips it. */
export const emailNoopFlips =
  (held: boolean): Mutation =>
  (base) => ({
    updateEmailVerifiedGuarded: async (p) => {
      const answer = await emailOf(base)(p)
      if (
        answer === 'ok' &&
        p.expectedEmailVerified === p.emailVerified &&
        p.emailVerified === held
      ) {
        await emailOf(base)({ ...p, emailVerified: !p.emailVerified })
      }
      return answer
    }
  })

/** A verified-flag write that answers ok for a raise to verified and writes the account as unverified. */
export const emailAlwaysWritesUnverified: Mutation = (base) => ({
  updateEmailVerifiedGuarded: async (p) =>
    p.emailVerified && !p.expectedEmailVerified
      ? await emailOf(base)({ ...p, emailVerified: false })
      : await emailOf(base)(p)
})

/** A directory that treats an empty account id as one it can write the verified flag of. */
export const emailEmptyIdWrites: Mutation = (base) => ({
  updateEmailVerifiedGuarded: async (p) => (p.userId === '' ? 'ok' : await emailOf(base)(p))
})

/** A verified-flag write that judges an absent account as unverified, so it answers on the flag first. */
export const emailAbsentIsUnverified: Mutation = (base) => ({
  updateEmailVerifiedGuarded: async (p) => {
    const answer = await emailOf(base)(p)
    return answer === 'not_found' && !p.expectedEmailVerified ? 'email_verified_changed' : answer
  }
})
