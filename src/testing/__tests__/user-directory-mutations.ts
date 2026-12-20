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

/** The correct directory a row breaks one method of. */
export type Base = IUserDirectoryRepository
/** The optional role write of the port, present on the directory the rows start from. */
export type Role = NonNullable<Base['updateRole']>
/** The optional guarded status write of the port, present on the directory the rows start from. */
export type Status = NonNullable<Base['updateStatusGuarded']>

/** What a row changes: the methods it replaces, given the correct directory and the tenants seen. */
export type Mutation = (base: Base, tenants: () => string[]) => Partial<Base>

/** One broken directory, the case it must fail, why, and the exact failure message. */
export interface Row {
  readonly name: string
  readonly why: string
  readonly message: string
  readonly mutate: Mutation
}

/** The role write of a directory that is known to implement it. */
export const roleOf = (base: Base): Role => base.updateRole as Role
/** The guarded status write of a directory that is known to implement it. */
export const statusOf = (base: Base): Status => base.updateStatusGuarded as Status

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
      const [, at, id] = JSON.parse(Buffer.from(p.cursor, 'base64url').toString()) as [
        string,
        number,
        string
      ]
      const cursor = Buffer.from(JSON.stringify([p.tenantId, at, id])).toString('base64url')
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
