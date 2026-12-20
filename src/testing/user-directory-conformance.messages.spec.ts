/**
 * @fileoverview The failure message of every user directory kit assertion, pinned: a directory
 * that breaks exactly one rule makes the matching case fail with exactly the message the table
 * holds.
 *
 * @layer Testing
 */

import type {
  IUserDirectoryRepository,
  ListUsersParams,
  UserDirectoryPage
} from '../server/interfaces/user-directory-repository.interface'
import type { SafeAuthUser } from '../server/interfaces/user-repository.interface'
import { createInMemoryUserDirectoryStore } from './in-memory-user-directory-store'
import { userDirectoryPortConformanceCases } from './user-directory-conformance'

type Base = IUserDirectoryRepository
type Write = NonNullable<Base['updateRole']>
type Mutation = (base: Base, tenants: () => string[]) => Partial<Base>

interface Row {
  name: string
  message: string
  mutate: Mutation
}

const withList =
  (
    change: (page: UserDirectoryPage, p: ListUsersParams, base: Base) => Promise<UserDirectoryPage>
  ): Mutation =>
  (base) => ({ list: async (p) => await change(await base.list(p), p, base) })

const withoutKey = <T extends object, K extends keyof T>(value: T, key: K): Omit<T, K> => {
  const { [key]: _dropped, ...rest } = value
  return rest
}

const current = async (base: Base, tenantId: string, userId: string): Promise<SafeAuthUser> => {
  const rows = (await base.list({ tenantId, limit: 100 })).items
  const found = rows.find((r) => r.id === userId)
  if (found === undefined) throw new Error('no such row')
  return found
}

const roleOf = (base: Base): Write => base.updateRole as Write
const statusOf = (base: Base): NonNullable<Base['updateStatusGuarded']> =>
  base.updateStatusGuarded as NonNullable<Base['updateStatusGuarded']>

/** Both writes land unguarded, and the first one to start is told `ok`, the second `last_admin`. */
const answeringOneLast: Mutation = (base) => {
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

/** A list that ignores one filter. */
const ignoring =
  (key: 'statuses' | 'roles' | 'emailVerified' | 'mfaEnabled'): Mutation =>
  (base) => ({ list: async (p) => await base.list(withoutKey(p, key)) })

/** A list that applies the text filter to one field only. */
const queryOn =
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

/** Both guards read the holders, then both write: the interleaving a transaction forbids. */
const racy: Mutation = (base) => {
  const holders = async (
    tenantId: string,
    role: string | undefined,
    skip: string
  ): Promise<number> =>
    (
      await base.list({ tenantId, roles: role === undefined ? [] : [role], limit: 100 })
    ).items.filter((r) => r.status !== 'suspended' && r.id !== skip).length
  return {
    updateRole: async (p) => {
      const others = await holders(p.tenantId, p.protectedRole, p.userId)
      await Promise.resolve()
      return others === 0 ? 'last_admin' : await roleOf(base)(withoutKey(p, 'protectedRole'))
    },
    updateStatusGuarded: async (p) => {
      const others = await holders(p.tenantId, p.protectedRole, p.userId)
      await Promise.resolve()
      return others === 0
        ? 'last_admin'
        : await (base.updateStatusGuarded as NonNullable<Base['updateStatusGuarded']>)(
            withoutKey(p, 'protectedRole')
          )
    }
  }
}

const ROWS: Row[] = [
  {
    name: 'read.list-tenant-isolation',
    message: "list must return exactly the tenant's accounts: none of another tenant's",
    mutate: (base, tenants) => ({
      list: async (p) => ({
        items: (await Promise.all(tenants().map((t) => base.list({ ...p, tenantId: t })))).flatMap(
          (x) => x.items
        ),
        nextCursor: null
      })
    })
  },
  {
    name: 'read.list-safe-projection',
    message:
      'a listed row must not carry passwordHash, mfaSecret or mfaRecoveryCodes, not even as undefined',
    mutate: withList(async (page) => ({
      ...page,
      items: page.items.map((r) => ({ ...r, passwordHash: 'x' }))
    }))
  },
  {
    name: 'read.list-order-and-paging',
    message: 'a page must hold at most `limit` rows',
    mutate: (base) => ({ list: async (p) => await base.list({ ...p, limit: 100 }) })
  },
  {
    name: 'read.list-order-and-paging',
    message: 'a page that leaves rows behind must answer a cursor',
    mutate: withList(async (page) => ({ ...page, nextCursor: null }))
  },
  {
    name: 'read.list-order-and-paging',
    message:
      'rows must come in (createdAt DESC, id DESC) order, each exactly once across the pages',
    mutate: withList(async (page) => ({ ...page, items: [...page.items].reverse() }))
  },
  {
    name: 'read.list-filters',
    message: 'the statuses filter must select exactly the named statuses',
    mutate: ignoring('statuses')
  },
  {
    name: 'read.list-filters',
    message: 'the roles filter must select exactly the named roles',
    mutate: ignoring('roles')
  },
  {
    name: 'read.list-filters',
    message: 'emailVerified false must select only unverified accounts',
    mutate: ignoring('emailVerified')
  },
  {
    name: 'read.list-filters',
    message: 'mfaEnabled true must select only accounts with MFA',
    mutate: ignoring('mfaEnabled')
  },
  {
    name: 'read.list-filters',
    message: 'the query must match the name, ignoring case',
    mutate: queryOn('email')
  },
  {
    name: 'read.list-filters',
    message: 'the query must match the e-mail, ignoring case',
    mutate: queryOn('name')
  },
  {
    name: 'read.list-filters',
    message: 'filters must combine with AND',
    mutate: (base) => ({
      list: async (p) =>
        await base.list(
          p.statuses !== undefined && p.roles !== undefined ? withoutKey(p, 'roles') : p
        )
    })
  },
  {
    name: 'read.list-cursor-restarts',
    message: 'the arrangement needs a second page in the other tenant',
    mutate: withList(async (page) => ({ ...page, nextCursor: null }))
  },
  {
    name: 'read.list-cursor-restarts',
    message:
      'a malformed or foreign cursor must restart from the first page and never widen the tenant',
    mutate: (base) => ({
      list: async (p) =>
        p.cursor === 'not-a-cursor' ? { items: [], nextCursor: null } : await base.list(p)
    })
  },
  {
    name: 'read.count-tallies',
    message:
      "count must tally the tenant's accounts by status and role, and its unverified and MFA accounts",
    mutate: (base) => ({ count: async (p) => ({ ...(await base.count(p)), total: 99 }) })
  },
  {
    name: 'read.count-tallies',
    message: 'count must apply the same text filter list applies',
    mutate: (base) => ({ count: async (p) => await base.count(withoutKey(p, 'query')) })
  },
  {
    name: 'write.role.ok-and-not-found',
    message: 'a matching role write must answer ok',
    mutate: () => ({ updateRole: async () => 'role_changed' })
  },
  {
    name: 'write.role.ok-and-not-found',
    message: 'ok must have written the role',
    mutate: () => ({ updateRole: async () => 'ok' })
  },
  {
    name: 'write.role.ok-and-not-found',
    message: 'an account of another tenant, or none, must answer not_found',
    mutate: (base) => ({
      updateRole: async (p) => {
        const answer = await roleOf(base)(p)
        return answer === 'not_found' ? 'role_changed' : answer
      }
    })
  },
  {
    name: 'write.role.pair-compare',
    message:
      'a role write whose expected role or expected status is stale must answer role_changed',
    mutate: (base) => ({
      updateRole: async (p) => {
        const row = await current(base, p.tenantId, p.userId)
        return await roleOf(base)({ ...p, expectedRole: row.role, expectedStatus: row.status })
      }
    })
  },
  {
    name: 'write.role.pair-compare',
    message: 'a stale write must change nothing',
    mutate: (base) => ({
      updateRole: async (p) => {
        const row = await current(base, p.tenantId, p.userId)
        await roleOf(base)({ ...p, expectedRole: row.role, expectedStatus: row.status })
        return 'role_changed'
      }
    })
  },
  {
    name: 'write.role.last-admin',
    message:
      'demoting the only admin outside a blocked status must answer last_admin, a blocked admin does not count',
    mutate: (base) => ({
      updateRole: async (p) => await roleOf(base)(withoutKey(p, 'protectedRole'))
    })
  },
  {
    name: 'write.role.last-admin',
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
    message: 'without a protectedRole there is no last-holder check',
    mutate: (base) => ({
      updateRole: async (p) =>
        p.protectedRole === undefined ? 'last_admin' : await roleOf(base)(p)
    })
  },
  {
    name: 'write.status.ok-and-not-found',
    message: 'a matching status write must answer ok',
    mutate: () => ({ updateStatusGuarded: async () => 'status_changed' })
  },
  {
    name: 'write.status.ok-and-not-found',
    message: 'ok must have written the status',
    mutate: () => ({ updateStatusGuarded: async () => 'ok' })
  },
  {
    name: 'write.status.ok-and-not-found',
    message: 'an account of another tenant, or none, must answer not_found',
    mutate: (base) => ({
      updateStatusGuarded: async (p) => {
        const answer = await statusOf(base)(p)
        return answer === 'not_found' ? 'status_changed' : answer
      }
    })
  },
  {
    name: 'write.status.pair-compare',
    message:
      'a status write whose expected status or expected role is stale must answer status_changed',
    mutate: (base) => ({
      updateStatusGuarded: async (p) => {
        const row = await current(base, p.tenantId, p.userId)
        return await statusOf(base)({ ...p, expectedRole: row.role, expectedStatus: row.status })
      }
    })
  },
  {
    name: 'write.status.pair-compare',
    message: 'a stale write must change nothing',
    mutate: (base) => ({
      updateStatusGuarded: async (p) => {
        const row = await current(base, p.tenantId, p.userId)
        await statusOf(base)({ ...p, expectedRole: row.role, expectedStatus: row.status })
        return 'status_changed'
      }
    })
  },
  {
    name: 'write.status.last-admin',
    message: 'blocking the only admin outside a blocked status must answer last_admin',
    mutate: (base) => ({
      updateStatusGuarded: async (p) => await statusOf(base)(withoutKey(p, 'protectedRole'))
    })
  },
  {
    name: 'write.status.last-admin',
    message: 'blocking a non-admin is never the last admin',
    mutate: (base) => ({
      updateStatusGuarded: async (p) =>
        p.expectedRole === 'member' ? 'last_admin' : await statusOf(base)(p)
    })
  },
  {
    name: 'write.concurrent.two-demotions-keep-an-admin',
    message: 'two demotions: one write must apply and the other must answer last_admin, got ok,ok',
    mutate: racy
  },
  {
    name: 'write.concurrent.two-blocks-keep-an-admin',
    message: 'two blocks: one write must apply and the other must answer last_admin, got ok,ok',
    mutate: racy
  },
  {
    name: 'write.concurrent.two-demotions-keep-an-admin',
    message: 'two demotions: exactly one admin must remain',
    mutate: answeringOneLast
  },
  {
    name: 'write.concurrent.two-blocks-keep-an-admin',
    message: 'two blocks: exactly one admin must remain',
    mutate: answeringOneLast
  }
]

describe('every user directory kit assertion fails with its own message', () => {
  it.each(ROWS.map((row) => [`${row.name}: ${row.message}`, row] as const))(
    '%s',
    async (_label, row) => {
      // Arrange
      const store = createInMemoryUserDirectoryStore()
      const seen = new Set<string>()
      const seed: typeof store.adapter.seed = async (account) => {
        seen.add(account.tenantId)
        return await store.adapter.seed(account)
      }
      const directory = { ...store.directory, ...row.mutate(store.directory, () => [...seen]) }
      const found = userDirectoryPortConformanceCases(
        { ...store.adapter, seed, directory },
        { requireAll: true }
      ).find((c) => c.name === row.name)

      // Act
      const message = await found?.run().then(
        () => 'the case passed',
        (error: unknown) => (error instanceof Error ? error.message : String(error))
      )

      // Assert
      expect(message).toBe(row.message)
    }
  )
})
