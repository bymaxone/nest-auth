/**
 * @fileoverview Stores that judge the platform user port wrongly in a way only a whole store can
 * show: a last-admin rule that counts the wrong accounts, a pair compare that reads half the pair,
 * a refused create that rewrites the kept row, a listing that orders or pages badly, and two
 * correct stores that judge the two checks in the other order. Each row names the case it must fail
 * (or pass) and the exact message. Spec-only data, replayed by `platform-user-conformance.messages.spec.ts`.
 *
 * @layer Testing
 */

import type {
  AuthPlatformUser,
  IPlatformUserRepository as Repository,
  PlatformUserPage,
  SafeAuthPlatformUser
} from '../../server/interfaces/platform-user-repository.interface'
import type { Fault, FaultRow } from './platform-user-fault-rows'

const ASIDE = 'a refused create must leave the first account unchanged, its hash included'
const LISTED = 'a listed row must not carry the value of a secret field'
const ORDER =
  'rows must come in (createdAt DESC, id DESC) order, each exactly once across the pages'

/** Every account the good store lists, in its own order. */
async function everyRow(good: Repository): Promise<SafeAuthPlatformUser[]> {
  const page = await good.list?.({ limit: 100 })
  return page?.items ?? []
}

const folded = (status: string, blocked: readonly string[]): boolean =>
  blocked.some((one) => one.toLowerCase() === status.toLowerCase())
const exact = (status: string, blocked: readonly string[]): boolean => blocked.includes(status)
const always = (): boolean => true

/** How a store decides which accounts stay holders of the protected role, and what a write blocks. */
interface Judging {
  readonly writtenBlocked: (status: string, blocked: readonly string[]) => boolean
  readonly staysHolder: (status: string, blocked: readonly string[]) => boolean
}

/** Whether another holder of the protected role stays once `userId` loses its standing. */
async function otherHolderStays(
  good: Repository,
  userId: string,
  role: string | undefined,
  stays: (status: string) => boolean
): Promise<boolean> {
  const rows = await everyRow(good)
  return rows.some((one) => one.id !== userId && one.role === role && stays(one.status))
}

/** A status write that judges last_admin by `judging`, then writes without any last-admin rule. */
const statusJudged =
  (judging: Judging): Fault =>
  (good) => ({
    updateStatusGuarded: async (p) => {
      const row = await good.findById(p.userId)
      if (row === null) return 'not_found'
      const blocked = p.blockedStatuses ?? []
      if (judging.writtenBlocked(p.status, blocked) && row.role === p.protectedRole) {
        const stays = await otherHolderStays(good, row.id, p.protectedRole, (status) =>
          judging.staysHolder(status, blocked)
        )
        if (!stays) return 'last_admin'
      }
      return (await good.updateStatusGuarded?.({ ...p, blockedStatuses: [] })) ?? 'not_found'
    }
  })

/** A role write that judges last_admin first, correctly, then hands the write to the good store. */
const roleJudgedFirst: Fault = (good) => ({
  updateRole: async (p) => {
    const row = await good.findById(p.userId)
    if (row === null) return 'not_found'
    const blocked = p.blockedStatuses ?? []
    if (row.role === p.protectedRole && p.role !== p.protectedRole) {
      const stays = await otherHolderStays(
        good,
        row.id,
        p.protectedRole,
        (status) => !folded(status, blocked)
      )
      if (!stays) return 'last_admin'
    }
    return (await good.updateRole?.(p)) ?? 'not_found'
  }
})

/** A refused create after which the kept row reads back with the refused data's `key`. */
const overwrittenOnRefusal =
  (key: 'name' | 'passwordHash'): Fault =>
  (good) => {
    let latest: Partial<AuthPlatformUser> = {}
    return {
      create: async (data) => {
        try {
          return (await good.create?.(data)) as AuthPlatformUser
        } catch (error) {
          latest = { [key]: data[key] }
          throw error
        }
      },
      findByEmail: async (email) => {
        const row = await good.findByEmail(email)
        return row === null ? null : { ...row, ...latest }
      }
    }
  }

/** A listing that puts the value `secret` picks from the stored row into the name of every row. */
const secretInName =
  (secret: (stored: AuthPlatformUser) => string | null | undefined): Fault =>
  (good) => ({
    list: async (params) => {
      const page = await good.list?.(params)
      if (page === undefined) throw new Error('the good store has no list')
      const items: SafeAuthPlatformUser[] = []
      for (const item of page.items) {
        const stored = await good.findByEmail(item.email)
        items.push({ ...item, name: (stored === null ? undefined : secret(stored)) ?? item.name })
      }
      return { ...page, items }
    }
  })

/** A listing the store sorts and pages itself, with `compare` as the order and a numeric cursor. */
const reordered =
  (compare: (a: SafeAuthPlatformUser, b: SafeAuthPlatformUser) => number): Fault =>
  (good) => ({
    list: async (params): Promise<PlatformUserPage> => {
      const { cursor: _cursor, limit: _limit, ...filters } = params
      const rows = ((await good.list?.({ ...filters, limit: 100 }))?.items ?? []).sort(compare)
      const from = params.cursor === undefined || params.cursor === null ? 0 : Number(params.cursor)
      const to = from + params.limit
      return { items: rows.slice(from, to), nextCursor: to < rows.length ? String(to) : null }
    }
  })

/** A listing whose pages after the first are changed by `change`. */
const laterPagesAs =
  (change: (items: SafeAuthPlatformUser[]) => SafeAuthPlatformUser[]): Fault =>
  (good) => ({
    list: async (params) => {
      const page = await good.list?.(params)
      if (page === undefined) throw new Error('the good store has no list')
      return params.cursor === undefined || params.cursor === null
        ? page
        : { ...page, items: change([...page.items]) }
    }
  })

/** A listing that reads an empty `statuses` as no filter, which the port tells callers never to send, so both readings must reach the case. */
const emptyStatusesMeansAll: Fault = (good) => ({
  list: async (params) => {
    const { statuses, ...rest } = params
    const page = await good.list?.({
      ...rest,
      ...(statuses === undefined || statuses.length === 0 ? {} : { statuses })
    })
    if (page === undefined) throw new Error('the good store has no list')
    return page
  }
})

/** A role write that reads the status of the pair and never the role. */
const rolePairHalf: Fault = (good) => ({
  updateRole: async (p) => {
    const row = await good.findById(p.userId)
    if (row === null) return 'not_found'
    if (row.status !== p.expectedStatus) return 'role_changed'
    return (await good.updateRole?.({ ...p, expectedRole: row.role })) ?? 'not_found'
  }
})

/** A status write that answers last_admin and writes the status all the same. */
const writesThenRefuses: Fault = (good) => ({
  updateStatusGuarded: async (p) => {
    const answer = await good.updateStatusGuarded?.(p)
    if (answer === 'last_admin') await good.updateStatus(p.userId, p.status)
    return answer ?? 'not_found'
  }
})

const sameInstant = (a: SafeAuthPlatformUser, b: SafeAuthPlatformUser): number =>
  b.createdAt.getTime() - a.createdAt.getTime()

export const storeRows: readonly FaultRow[] = [
  {
    name: 'write.create-duplicate',
    why: 'a refused create that rewrites only the name of the kept row',
    message: ASIDE,
    fault: overwrittenOnRefusal('name')
  },
  {
    name: 'write.create-duplicate',
    why: 'a refused create that rewrites only the hash of the kept row',
    message: ASIDE,
    fault: overwrittenOnRefusal('passwordHash')
  },
  {
    name: 'write.role.pair-compare',
    why: 'a role write that compares the status and ignores the expected role',
    message: 'a role write whose expected role is stale must answer role_changed',
    fault: rolePairHalf
  },
  {
    name: 'write.status.last-admin',
    why: 'a store that counts blocked admins as holders',
    message: 'blocking the only admin outside a blocked status must answer last_admin',
    fault: statusJudged({ writtenBlocked: exact, staysHolder: always })
  },
  {
    name: 'write.status.last-admin',
    why: 'the last-admin rule applied to any status write',
    message: 'writing a status that is not blocked is never the last admin',
    fault: statusJudged({
      writtenBlocked: always,
      staysHolder: (status, blocked) => !folded(status, blocked)
    })
  },
  {
    name: 'write.status.last-admin',
    why: 'a last_admin answer that writes the status',
    message: 'last_admin must write nothing',
    fault: writesThenRefuses
  },
  {
    name: 'write.status.spelling-other-holder',
    why: 'the written status compared in any letter case, the stored holders compared exactly',
    message:
      'an admin stored in a blocked status counts as blocked when blockedStatuses spells it in another letter case, so blocking the only other admin must answer last_admin',
    fault: statusJudged({
      writtenBlocked: folded,
      staysHolder: (status, blocked) => !exact(status, blocked)
    }),
    lowerCase: true
  },
  {
    name: 'read.list-safe-projection',
    why: 'the MFA secret in the name of every row',
    message: LISTED,
    fault: secretInName((stored) => stored.mfaSecret)
  },
  {
    name: 'read.list-safe-projection',
    why: 'a recovery code in the name of every row',
    message: LISTED,
    fault: secretInName((stored) => stored.mfaRecoveryCodes?.[0])
  },
  {
    name: 'read.list-filters',
    why: 'an empty statuses list read as no filter, which the port tells callers never to send',
    message: null,
    fault: emptyStatusesMeansAll
  },
  {
    name: 'read.list-order-and-paging',
    why: 'equal creation times broken by id ascending',
    message: ORDER,
    fault: reordered((a, b) => sameInstant(a, b) || (a.id < b.id ? -1 : 1))
  },
  {
    name: 'read.list-order-and-paging',
    why: 'a second page that drops a row',
    message: ORDER,
    fault: laterPagesAs((items) => items.slice(1))
  },
  {
    name: 'read.list-order-and-paging',
    why: 'a second page that repeats a row',
    message: ORDER,
    fault: laterPagesAs((items) => [...items, ...items.slice(0, 1)])
  },
  {
    name: 'write.role.pair-compare',
    why: 'last_admin judged before the expected pair, which the port does not order',
    message: null,
    fault: roleJudgedFirst
  },
  {
    name: 'write.status.pair-compare',
    why: 'last_admin judged before the expected pair, which the port does not order',
    message: null,
    fault: statusJudged({
      writtenBlocked: folded,
      staysHolder: (status, blocked) => !folded(status, blocked)
    })
  }
]
