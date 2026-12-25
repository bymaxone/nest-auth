/**
 * @fileoverview Stores that break one rule of the platform user port in a way no altered answer can
 * show: a write that is applied though the answer says it is not, a refusal of the wrong kind, a
 * second row written by a refused create. Each row names the case it must fail and the exact message.
 * Spec-only data, replayed by `platform-user-conformance.messages.spec.ts`.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'
import { AUTH_ERROR_CODES } from '../../server/errors/auth-error-codes'
import { AuthException } from '../../server/errors/auth-exception'
import type {
  AuthPlatformUser,
  IPlatformUserRepository as Repository
} from '../../server/interfaces/platform-user-repository.interface'
import type { PlatformUserVocabulary } from '../platform-user-conformance.types'

/** The methods a fault replaces. */
export type Fault = (good: Repository, v: PlatformUserVocabulary) => Partial<Repository>

/** What a row expects: the exact message, a pattern for one with a drawn value, or a pass. */
export interface FaultRow {
  readonly name: string
  readonly why: string
  readonly message: string | RegExp | null
  readonly fault: Fault
  /** Also run under a vocabulary spelled in lower case. */
  readonly lowerCase?: boolean
}

const taken = (): AuthException => new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
export const stranger = (): string => `stranger-${randomUUID()}@conformance.test`

/** A `create` that answers what the good one stored, changed by `change`. */
const createdAs =
  (change: (row: AuthPlatformUser) => Partial<AuthPlatformUser>): Fault =>
  (good) => ({
    create: async (data) => {
      const row = await good.create?.(data)
      if (row === undefined) throw new Error('the good store has no create')
      return { ...row, ...change(row) }
    }
  })

/** A `findByEmail` that answers what the good one found, changed by `change`. */
const foundAs =
  (change: (row: AuthPlatformUser) => Partial<AuthPlatformUser>): Fault =>
  (good) => ({
    findByEmail: async (email) => {
      const row = await good.findByEmail(email)
      return row === null ? null : { ...row, ...change(row) }
    }
  })

/** The list a good store answers, each row changed by `change`, given the stored row. */
export const listedAs =
  (change: (item: Record<string, unknown>, stored: AuthPlatformUser | null) => unknown): Fault =>
  (good) => ({
    list: async (params) => {
      const page = await good.list?.(params)
      if (page === undefined) throw new Error('the good store has no list')
      const items = []
      for (const item of page.items) {
        items.push(change({ ...item }, await good.findByEmail(item.email)))
      }
      return { ...page, items } as typeof page
    }
  })

/** A role write that a stale pair does not stop: the first one is applied under the real pair, then refused. */
const writtenAnyway: Fault = (good, v) => {
  const first = new Map<string, string>()
  return {
    updateRole: async (p) => {
      const row = await good.findById(p.userId)
      if (row === null) return 'not_found'
      const pair = `${row.role}/${row.status}`
      const seen = first.get(p.userId) ?? pair
      first.set(p.userId, seen)
      if (seen === `${p.expectedRole}/${p.expectedStatus}`) return 'ok'
      if (seen === pair) {
        await good.updateRole?.({
          userId: p.userId,
          expectedRole: row.role,
          expectedStatus: row.status,
          role: v.memberRole
        })
      }
      return 'role_changed'
    }
  }
}

const KEYS =
  'a listed row must carry only the safe fields of an account, not even a secret key as undefined'
const GOT = (what: string): RegExp =>
  new RegExp(
    `^a taken e-mail address \\(.+\\) must be refused with auth\\.email_already_exists, got ${what}$`
  )

/** A store that compares the blocked statuses by their exact spelling. */
const exactSpelling: Fault = (good, v) => ({
  updateRole: async (p) =>
    (await good.updateRole?.({
      ...p,
      blockedStatuses: (p.blockedStatuses ?? []).filter((status) => status === v.blockedStatus)
    })) ?? 'not_found',
  updateStatusGuarded: async (p) =>
    (await good.updateStatusGuarded?.({
      ...p,
      blockedStatuses: (p.blockedStatuses ?? []).filter((status) => status === v.blockedStatus)
    })) ?? 'not_found'
})

const spellingRows: readonly FaultRow[] = [
  {
    name: 'write.role.spelling-other-holder',
    why: 'blocked statuses compared by exact spelling',
    message:
      'an admin stored in a blocked status counts as blocked when blockedStatuses spells it in another letter case, so demoting the only other admin must answer last_admin',
    fault: exactSpelling,
    lowerCase: true
  },
  {
    name: 'write.status.spelling-written',
    why: 'blocked statuses compared by exact spelling',
    message:
      'a status that blockedStatuses spells in another letter case is blocked, so blocking the only admin with it must answer last_admin',
    fault: exactSpelling,
    lowerCase: true
  },
  {
    name: 'write.status.spelling-other-holder',
    why: 'blocked statuses compared by exact spelling',
    message:
      'an admin stored in a blocked status counts as blocked when blockedStatuses spells it in another letter case, so blocking the only other admin must answer last_admin',
    fault: exactSpelling,
    lowerCase: true
  }
]

export const faultRows: readonly FaultRow[] = [
  {
    name: 'read.list-safe-projection',
    why: 'a leaked key on the first row only',
    message: KEYS,
    fault: (good, v) => {
      let drawn = 0
      return listedAs((item) => {
        drawn += 1
        return drawn === 1 ? { ...item, passwordHash: undefined } : item
      })(good, v)
    }
  },
  {
    name: 'read.list-safe-projection',
    why: 'a secret value in the name of the first row only',
    message: 'a listed row must not carry the value of a secret field',
    fault: (good, v) => {
      let drawn = 0
      return listedAs((item, stored) => {
        drawn += 1
        return drawn === 1 ? { ...item, name: stored?.passwordHash } : item
      })(good, v)
    }
  },
  {
    name: 'read.list-safe-projection',
    why: 'a platform id is a safe key',
    message: null,
    fault: listedAs((item) => ({ ...item, platformId: 'platform-1' }))
  },
  {
    name: 'write.create-ok',
    why: 'no id',
    message: 'create must answer the stored row with its id',
    fault: createdAs(() => ({ id: '' }))
  },
  {
    name: 'write.create-ok',
    why: 'another name only',
    message: 'create must store the e-mail and the name it was given',
    fault: createdAs(() => ({ name: 'Another' }))
  },
  {
    name: 'write.create-ok',
    why: 'another e-mail only',
    message: 'create must store the e-mail and the name it was given',
    fault: createdAs(() => ({ email: 'another@conformance.test' }))
  },
  {
    name: 'write.create-ok',
    why: 'another status only',
    message: 'create must store the role and the status it was given',
    fault: createdAs(() => ({ status: 'another' }))
  },
  {
    name: 'write.create-ok',
    why: 'another role only',
    message: 'create must store the role and the status it was given',
    fault: createdAs(() => ({ role: 'another' }))
  },
  {
    name: 'write.create-duplicate',
    why: 'a refusal that carries no code',
    message: GOT('untyped'),
    fault: (good) => ({
      create: async (data) => {
        try {
          return (await good.create?.(data)) as AuthPlatformUser
        } catch {
          throw new Error('boom')
        }
      }
    })
  },
  {
    name: 'write.create-duplicate',
    why: 'a refusal that looks at the exact spelling only',
    message: GOT('created'),
    fault: (good) => ({
      create: async (data) => {
        const found = await good.findByEmail(data.email)
        if (found === null) return (await good.create?.(data)) as AuthPlatformUser
        if (found.email === data.email) throw taken()
        return (await good.create?.({ ...data, email: stranger() })) as AuthPlatformUser
      }
    })
  },
  ...(['id', 'passwordHash', 'name', 'role'] as const).map((key): FaultRow => ({
    name: 'write.create-duplicate',
    why: `the first account comes back with another ${key}`,
    message: 'a refused create must leave the first account unchanged, its hash included',
    fault: foundAs(() => ({ [key]: 'changed' }))
  })),
  {
    name: 'write.create-duplicate',
    why: 'a refused create that writes a second row',
    message: 'a refused create must not write a second row',
    fault: (good) => ({
      create: async (data) => {
        try {
          return (await good.create?.(data)) as AuthPlatformUser
        } catch (error) {
          await good.create?.({ ...data, email: stranger() })
          throw error
        }
      }
    })
  },
  {
    name: 'write.create-concurrent',
    why: 'every create stores a row',
    message: 'of concurrent creates for one e-mail address exactly one must be stored, got 4',
    fault: (good) => ({
      create: async (data) =>
        (await good.create?.({ ...data, email: stranger() })) as AuthPlatformUser
    })
  },
  {
    name: 'write.create-concurrent',
    why: 'every loser is refused without a code',
    message: 'the creates that lose the race must be refused with auth.email_already_exists',
    fault: (good) => ({
      create: async (data) => {
        try {
          return (await good.create?.(data)) as AuthPlatformUser
        } catch {
          throw new Error('boom')
        }
      }
    })
  },
  {
    name: 'write.create-concurrent',
    why: 'one loser is refused with a code and the others without',
    message: 'the creates that lose the race must be refused with auth.email_already_exists',
    fault: (good) => {
      let losers = 0
      return {
        create: async (data) => {
          try {
            return (await good.create?.(data)) as AuthPlatformUser
          } catch (error) {
            losers += 1
            throw losers === 1 ? error : new Error('boom')
          }
        }
      }
    }
  },
  {
    name: 'write.create-concurrent',
    why: 'a losing create that writes a second row',
    message: 'concurrent creates must leave one row',
    fault: (good) => ({
      create: async (data) => {
        try {
          return (await good.create?.(data)) as AuthPlatformUser
        } catch (error) {
          await good.create?.({ ...data, email: stranger() })
          throw error
        }
      }
    })
  },
  {
    name: 'write.role.ok-and-not-found',
    why: 'ok that writes nothing',
    message: 'ok must have written the role',
    fault: (good) => ({
      updateRole: async (p) => ((await good.findById(p.userId)) === null ? 'not_found' : 'ok')
    })
  },
  {
    name: 'write.role.pair-compare',
    why: 'a stale write that changes the role',
    message: 'a stale role write must not change the role',
    fault: writtenAnyway
  },
  {
    name: 'write.role.pair-compare',
    why: 'a stale write that changes the status',
    message: 'a stale role write must not change the status',
    fault: (good, v) => ({
      updateRole: async (p) => {
        await good.updateStatus(p.userId, v.activeStatus)
        return 'role_changed'
      }
    })
  },
  {
    name: 'write.status.ok-and-not-found',
    why: 'ok that writes nothing',
    message: 'ok must have written the status',
    fault: (good) => ({
      updateStatusGuarded: async (p) =>
        (await good.findById(p.userId)) === null ? 'not_found' : 'ok'
    })
  },
  {
    name: 'write.status.pair-compare',
    why: 'a stale write that changes the status',
    message: 'a stale status write must not change the status',
    fault: (good, v) => ({
      updateStatusGuarded: async (p) => {
        await good.updateStatus(p.userId, v.blockedStatus)
        return 'status_changed'
      }
    })
  },
  {
    name: 'write.status.pair-compare',
    why: 'a stale write that changes the role',
    message: 'a stale status write must not change the role',
    fault: (good, v) => ({
      updateStatusGuarded: async (p) => {
        await good.updateRole?.({
          userId: p.userId,
          expectedRole: v.adminRole,
          expectedStatus: v.activeStatus,
          role: v.memberRole
        })
        return 'status_changed'
      }
    })
  },
  ...spellingRows
]
