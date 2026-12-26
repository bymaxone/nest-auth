/**
 * @fileoverview Stores broken for exactly one rule each, so a spec can show that every kit case
 * fails against a store that breaks the rule it checks. Spec-only: not exported and not built.
 *
 * Sequential rules are broken by tampering with what a call sends or answers. Concurrent rules are
 * broken by checking first, yielding, then writing without the guard: the window a store opens when
 * it reads and writes in two steps.
 *
 * @layer Testing
 */

import type {
  AuthMembership,
  IMembershipRepository,
  MembershipPage
} from '../../server/interfaces/membership-repository.interface'
import type {
  IWorkspaceRepository,
  WorkspaceRef
} from '../../server/interfaces/workspace-repository.interface'

export const OWNER = 'OWNER'
export const MEMBER = 'MEMBER'
const NONE = '__none__'

type Ws = IWorkspaceRepository
type Ms = IMembershipRepository

/** The two ports of a correct store, which a mutant wraps. */
export interface Ports {
  ws: Ws
  ms: Ms
}

/** The methods a mutant replaces. */
export interface Patch {
  ws?: Partial<Ws>
  ms?: Partial<Ms>
}

/** Builds the patch of a store broken for one rule. */
export type Mutant = (ports: Ports) => Patch

/** Yields to the other writer, the way an `await` between a read and a write does. */
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

/** The same object without one property. */
function omit<T extends object, K extends keyof T>(source: T, key: K): Omit<T, K> {
  const copy = { ...source } as Partial<T>
  delete copy[key]
  return copy as Omit<T, K>
}

/** A page of the list in reverse order. */
const reversed = <T>(page: MembershipPage<T>): MembershipPage<T> => ({
  ...page,
  items: [...page.items].reverse()
})

/** Answers an empty page to a cursor the list did not issue, instead of starting over. */
function strictCursors<P extends { cursor?: string }, T>(
  list: (p: P) => Promise<MembershipPage<T>>
): (p: P) => Promise<MembershipPage<T>> {
  const issued = new Set<string>()
  return async (p) => {
    if (p.cursor !== undefined && !issued.has(p.cursor)) return { items: [], nextCursor: null }
    const page = await list(p)
    if (page.nextCursor !== null) issued.add(page.nextCursor)
    return page
  }
}

/**
 * Pages a list by position, so a cursor taken from one list is accepted by another for the same
 * member; a string that is not a position restarts the list.
 */
function positionalCursors<P extends { cursor?: string; limit: number }, T>(
  list: (p: P) => Promise<MembershipPage<T>>
): (p: P) => Promise<MembershipPage<T>> {
  return async (p) => {
    const all = (await list({ ...p, cursor: undefined, limit: 100 })).items
    const from = /^\d+$/.test(p.cursor ?? '') ? Number(p.cursor) : 0
    const end = from + p.limit
    return { items: all.slice(from, end), nextCursor: end < all.length ? String(end) : null }
  }
}

/**
 * Pages a list whose cursor remembers a position and the member it was issued for, and nothing of
 * the exclusion, so a cursor read under another exclusion resumes mid-list.
 */
function exclusionBlindCursors<P extends { cursor?: string; limit: number; userId: string }, T>(
  list: (p: P) => Promise<MembershipPage<T>>
): (p: P) => Promise<MembershipPage<T>> {
  const issued = new Map<string, { userId: string; from: number }>()
  return async (p) => {
    const all = (await list({ ...p, cursor: undefined, limit: 100 })).items
    const known = p.cursor === undefined ? undefined : issued.get(p.cursor)
    const from = known?.userId === p.userId ? known.from : 0
    const end = from + p.limit
    if (end >= all.length) return { items: all.slice(from, end), nextCursor: null }
    const cursor = `at-${issued.size}`
    issued.set(cursor, { userId: p.userId, from: end })
    return { items: all.slice(from, end), nextCursor: cursor }
  }
}

/** One instant every row is given by a store that tells rows apart by instant alone. */
const TIED_AT = new Date(0)

/**
 * Gives every row one instant and a cursor that holds only that instant, so the rows after the
 * first page are never reached.
 */
function tiedInstants<P extends { cursor?: string; limit: number }, T extends { createdAt: Date }>(
  list: (p: P) => Promise<MembershipPage<T>>
): (p: P) => Promise<MembershipPage<T>> {
  return async (p) => {
    if (p.cursor !== undefined) return { items: [], nextCursor: null }
    const all = (await list({ ...p, limit: 100 })).items.map((row) => ({
      ...row,
      createdAt: TIED_AT
    }))
    return {
      items: all.slice(0, p.limit),
      nextCursor: all.length > p.limit ? String(TIED_AT.getTime()) : null
    }
  }
}

/** The role a member holds now, or the given one when the membership is gone. */
async function roleNow(
  ms: Ms,
  ref: WorkspaceRef,
  userId: string,
  fallback: string
): Promise<string> {
  return (await ms.find({ ...ref, userId }))?.role ?? fallback
}

/** How many active owners other than `userId` the workspace has. */
async function otherOwners(ms: Ms, ref: WorkspaceRef, userId: string): Promise<number> {
  const page = await ms.listForWorkspace({ ...ref, limit: 100 })
  const owners = page.items.filter((m: AuthMembership) => m.status === 'active' && m.role === OWNER)
  return owners.filter((m) => m.userId !== userId).length
}

/** Remembers every workspace created, so a mutant can look past the key a store should honor. */
function recording(ws: Ws, known: WorkspaceRef[]): Partial<Ws> {
  return {
    createWithOwner: async (p) => {
      known.push({ tenantId: p.tenantId, workspaceId: p.workspaceId })
      return ws.createWithOwner(p)
    }
  }
}

/** A role change that checks, yields, and writes with the last-owner guard off. */
const racyChangeRole = ({ ms }: Ports): Partial<Ms> => ({
  changeRole: async (p) => {
    if ((await ms.find(p))?.role !== p.expectedRole) return 'not_found'
    const actorRole = await roleNow(ms, p, p.actor.userId, p.actor.expectedRole)
    if (actorRole !== p.actor.expectedRole) return 'actor_changed'
    if (p.expectedRole === OWNER && (await otherOwners(ms, p, p.userId)) === 0) return 'last_owner'
    await tick()
    const actor = { userId: p.actor.userId, expectedRole: await roleNow(ms, p, p.actor.userId, '') }
    const expectedRole = await roleNow(ms, p, p.userId, p.expectedRole)
    return ms.changeRole({ ...p, ownerRole: NONE, expectedRole, actor })
  }
})

/** A removal that checks, yields, and writes with the last-owner guard off. */
const racyRemove = ({ ms }: Ports): Partial<Ms> => ({
  remove: async (p) => {
    const row = await ms.find(p)
    if (row === null) return 'not_found'
    if (p.expectedRole !== undefined && row.role !== p.expectedRole) return 'not_found'
    if (row.role === OWNER && (await otherOwners(ms, p, p.userId)) === 0) return 'last_owner'
    await tick()
    const judged =
      p.actor === undefined
        ? {}
        : {
            expectedRole: await roleNow(ms, p, p.userId, ''),
            actor: {
              userId: p.actor.userId,
              expectedRole: await roleNow(ms, p, p.actor.userId, '')
            }
          }
    return ms.remove({ ...omit(omit(p, 'actor'), 'expectedRole'), ownerRole: NONE, ...judged })
  }
})

/** A transfer that checks, yields, and then promotes and demotes without re-reading the owner. */
const racyTransfer = ({ ms }: Ports): Partial<Ms> => ({
  transferOwnership: async (p) => {
    const from = await ms.find({ ...p, userId: p.fromUserId })
    if (from?.role !== p.ownerRole) return 'not_found'
    if ((await ms.find({ ...p, userId: p.toUserId }))?.status !== 'active')
      return 'target_not_member'
    await tick()
    const to = await roleNow(ms, p, p.toUserId, '')
    const promoted = await ms.changeRole({
      ...p,
      userId: p.toUserId,
      role: p.ownerRole,
      expectedRole: to,
      actor: { userId: p.toUserId, expectedRole: to }
    })
    if (promoted !== 'ok' || p.demoteFromTo === null)
      return promoted === 'ok' ? 'ok' : 'target_not_member'
    const was = await roleNow(ms, p, p.fromUserId, '')
    await ms.changeRole({
      ...p,
      userId: p.fromUserId,
      role: p.demoteFromTo,
      expectedRole: was,
      actor: { userId: p.fromUserId, expectedRole: was },
      ownerRole: NONE
    })
    return 'ok'
  }
})

/** An account removal that decides the last-owner rule, yields, and removes with the guard off. */
const racyRemoveAll = ({ ms }: Ports): Partial<Ms> => ({
  removeAllForUser: async (p) => {
    const sole = await ms.listSoleOwned({ ...p, limit: 100 })
    if (sole.items.length > 0) {
      return { result: 'last_owner', workspaceIds: sole.items.map((w) => w.id) }
    }
    await tick()
    return ms.removeAllForUser({ ...p, ownerRole: NONE })
  }
})

/** A status change that compares the status, yields, and writes against whatever is stored by then. */
const racyUpdateStatus = ({ ws }: Ports): Partial<Ws> => ({
  updateStatus: async (p) => {
    const row = await ws.findById(p)
    if (row === null) return 'not_found'
    if (row.status !== p.expectedStatus) return 'status_conflict'
    await tick()
    const now = await ws.findById(p)
    return ws.updateStatus({ ...p, expectedStatus: now?.status ?? p.expectedStatus })
  }
})

/** Lets a role change through whatever role the actor holds by now. */
async function actorAsNow(ms: Ms, p: Parameters<Ms['changeRole']>[0]): Promise<string> {
  return roleNow(ms, p, p.actor.userId, p.actor.expectedRole)
}

/** Mutants of the workspace port's rules. */
export const workspaceMutants: Record<string, Mutant> = {
  'ws.create.active-with-owner': ({ ws }) => ({
    ws: {
      createWithOwner: async (p) => {
        const result = await ws.createWithOwner(p)
        return result.status === 'created'
          ? { status: 'created', workspace: { ...result.workspace, status: 'suspended' } }
          : result
      }
    }
  }),
  'ws.create.limit-reached-writes-nothing': ({ ws }) => ({
    ws: { createWithOwner: (p) => ws.createWithOwner({ ...p, maxWorkspacesPerUser: 1_000_000 }) }
  }),
  'ws.find.every-status': ({ ws }) => ({
    ws: {
      findById: async (ref) => {
        const found = await ws.findById(ref)
        return found?.status === 'active' ? found : null
      }
    }
  }),
  'ws.find.both-halves': ({ ws }) => {
    const known: WorkspaceRef[] = []
    return {
      ws: {
        ...recording(ws, known),
        findById: (ref) => {
          const own = known.find((k) => k.workspaceId === ref.workspaceId)
          return ws.findById({
            tenantId: own?.tenantId ?? ref.tenantId,
            workspaceId: ref.workspaceId
          })
        }
      }
    }
  },
  'ws.rename.ok': () => ({ ws: { rename: async () => 'ok' } }),
  'ws.rename.missing-writes-nothing': ({ ws }) => ({
    ws: { rename: async (p) => ((await ws.findById(p)) === null ? 'ok' : ws.rename(p)) }
  }),
  'ws.rename.demoted-actor-actor_changed-name-kept': ({ ws, ms }) => ({
    ws: {
      rename: async (p) =>
        ws.rename({
          ...p,
          actor: { userId: p.actor.userId, expectedRole: await roleNow(ms, p, p.actor.userId, '') }
        })
    }
  }),
  'ws.status.cas-ok': ({ ws }) => ({
    ws: { updateStatus: (p) => ws.updateStatus({ ...p, deletionScheduledAt: null }) }
  }),
  'ws.status.stale-status-conflict': ({ ws }) => ({
    ws: {
      updateStatus: async (p) =>
        ws.updateStatus({
          ...p,
          expectedStatus: (await ws.findById(p))?.status ?? p.expectedStatus
        })
    }
  }),
  'ws.status.operator-round-trip': ({ ws }) => ({
    ws: {
      updateStatus: async (p) =>
        ws.updateStatus({
          ...p,
          expectedStatus: (await ws.findById(p))?.status ?? p.expectedStatus
        })
    }
  }),
  'ws.status.stale-instant-conflict': ({ ws }) => ({
    ws: { updateStatus: (p) => ws.updateStatus(omit(p, 'expectedDeletionScheduledAt')) }
  }),
  'ws.status.equal-instant-other-object-ok': ({ ws }) => ({
    ws: {
      updateStatus: async (p) =>
        p.expectedDeletionScheduledAt instanceof Date ? 'status_conflict' : ws.updateStatus(p)
    }
  }),
  'ws.status.undefined-instant-not-compared': ({ ws }) => ({
    ws: {
      updateStatus: (p) =>
        ws.updateStatus({
          ...p,
          expectedDeletionScheduledAt: p.expectedDeletionScheduledAt ?? null
        })
    }
  }),
  'ws.status.demoted-actor-actor_changed': ({ ws }) => ({
    ws: { updateStatus: (p) => ws.updateStatus(omit(p, 'actor')) }
  }),
  'ws.status.no-actor-skips-check': ({ ws }) => ({
    ws: {
      updateStatus: async (p) => (p.actor === undefined ? 'actor_changed' : ws.updateStatus(p))
    }
  }),
  'ws.status.missing-not-found': ({ ws }) => ({
    ws: {
      updateStatus: async (p) => {
        const result = await ws.updateStatus(p)
        return result === 'not_found' ? 'status_conflict' : result
      }
    }
  }),
  'ws.status.lost-cas-race': (ports) => ({ ws: racyUpdateStatus(ports) })
}

/** Mutants of the reads and the single-membership writes. */
export const membershipMutants: Record<string, Mutant> = {
  'm.find.every-status': ({ ms }) => ({
    ms: {
      find: async (ref) => {
        const found = await ms.find(ref)
        return found?.status === 'active' ? found : null
      }
    }
  }),
  'm.find.all-three-parts': ({ ms }) => ({
    ms: { find: async (ref) => (await ms.listForWorkspace({ ...ref, limit: 1 })).items[0] ?? null }
  }),
  'm.listForUser.only-active-in-active': ({ ws, ms }) => {
    const known: WorkspaceRef[] = []
    return {
      ws: recording(ws, known),
      ms: {
        listForUser: async (p) => {
          const items = []
          for (const ref of known.filter((k) => k.tenantId === p.tenantId)) {
            const [member, workspace] = [
              await ms.find({ ...ref, userId: p.userId }),
              await ws.findById(ref)
            ]
            if (member !== null && workspace !== null) items.push({ ...member, workspace })
          }
          return { items, nextCursor: null }
        }
      }
    }
  },
  'm.listForUser.order-and-pages': ({ ms }) => ({
    ms: { listForUser: async (p) => reversed(await ms.listForUser(p)) }
  }),
  'm.listForUser.bad-cursor-restarts': ({ ms }) => ({
    ms: { listForUser: strictCursors((p) => ms.listForUser(p)) }
  }),
  'm.countForWorkspace.active-only': ({ ms }) => ({
    ms: {
      countForWorkspace: async (ref) => {
        const all = await ms.countForWorkspace?.(ref)
        return (all ?? 0) + 1
      }
    }
  }),
  'm.listForWorkspace.includes-every-status': ({ ms }) => ({
    ms: {
      listForWorkspace: async (p) => {
        const page = await ms.listForWorkspace(p)
        return { ...page, items: page.items.filter((m) => m.status === 'active') }
      }
    }
  }),
  'm.listForUser.same-instant-pages': ({ ms }) => ({
    ms: { listForUser: tiedInstants((p) => ms.listForUser(p)) }
  }),
  'm.listForWorkspace.same-instant-pages': ({ ms }) => ({
    ms: { listForWorkspace: tiedInstants((p) => ms.listForWorkspace(p)) }
  }),
  'm.listForWorkspace.order-and-pages': ({ ms }) => ({
    ms: { listForWorkspace: async (p) => reversed(await ms.listForWorkspace(p)) }
  }),
  'm.listForWorkspace.bad-cursor-restarts': ({ ms }) => ({
    ms: { listForWorkspace: strictCursors((p) => ms.listForWorkspace(p)) }
  }),
  'm.create.ok': () => ({ ms: { create: async () => 'ok' } }),
  'm.create.duplicate-is-already_member': ({ ms }) => ({
    ms: {
      create: async (p) => {
        await ms.create(p)
        return 'ok'
      }
    }
  }),
  'm.create.suspended-is-already_member': ({ ms }) => ({
    ms: {
      create: async (p) => ((await ms.find(p))?.status === 'suspended' ? 'ok' : ms.create(p))
    }
  }),
  'm.create.missing-workspace': ({ ms }) => ({
    ms: {
      create: async (p) => {
        const result = await ms.create(p)
        return result === 'workspace_not_found' ? 'ok' : result
      }
    }
  }),
  'm.changeRole.ok': () => ({ ms: { changeRole: async () => 'ok' } }),
  'm.changeRole.sole-owner-last_owner': ({ ms }) => ({
    ms: { changeRole: (p) => ms.changeRole({ ...p, ownerRole: NONE }) }
  }),
  'm.changeRole.suspended-owner-does-not-count': ({ ms }) => ({
    ms: {
      changeRole: async (p) => {
        const all = await ms.listForWorkspace({ ...p, limit: 100 })
        const another = all.items.some((m) => m.role === OWNER && m.userId !== p.userId)
        return ms.changeRole(another ? { ...p, ownerRole: NONE } : p)
      }
    }
  }),
  'm.changeRole.stale-expected-role-not_found': ({ ms }) => ({
    ms: {
      changeRole: async (p) =>
        ms.changeRole({ ...p, expectedRole: await roleNow(ms, p, p.userId, p.expectedRole) })
    }
  }),
  'm.changeRole.demoted-actor-actor_changed': ({ ms }) => ({
    ms: {
      changeRole: async (p) =>
        ms.changeRole({
          ...p,
          actor: { userId: p.actor.userId, expectedRole: await actorAsNow(ms, p) }
        })
    }
  }),
  'm.remove.ok': () => ({ ms: { remove: async () => 'ok' } }),
  'm.remove.sole-owner-last_owner': ({ ms }) => ({
    ms: { remove: (p) => ms.remove({ ...p, ownerRole: NONE }) }
  }),
  'm.remove.leave-without-actor': ({ ms }) => ({
    ms: { remove: (p) => ms.remove(p.actor === undefined ? { ...p, ownerRole: NONE } : p) }
  }),
  'm.remove.stale-expected-role-not_found': ({ ms }) => ({
    ms: {
      remove: async (p) =>
        ms.remove(
          p.expectedRole === undefined
            ? p
            : { ...p, expectedRole: await roleNow(ms, p, p.userId, p.expectedRole) }
        )
    }
  }),
  'm.remove.demoted-actor-actor_changed': ({ ms }) => ({
    ms: { remove: (p) => ms.remove(omit(omit(p, 'actor'), 'expectedRole')) }
  })
}

/** Mutants of ownership: transfer, account removal, counts and the last-active workspace. */
export const ownerMutants: Record<string, Mutant> = {
  'm.transfer.ok-demotes': ({ ms }) => ({
    ms: { transferOwnership: (p) => ms.transferOwnership({ ...p, demoteFromTo: null }) }
  }),
  'm.transfer.null-keeps-two-owners': ({ ms }) => ({
    ms: {
      transferOwnership: (p) =>
        ms.transferOwnership({ ...p, demoteFromTo: p.demoteFromTo ?? MEMBER })
    }
  }),
  'm.transfer.non-owner-from-not_found': ({ ms }) => ({
    ms: {
      transferOwnership: async (p) => {
        const page = await ms.listForWorkspace({ ...p, limit: 100 })
        const owner = page.items.find((m) => m.role === p.ownerRole && m.status === 'active')
        return ms.transferOwnership({ ...p, fromUserId: owner?.userId ?? p.fromUserId })
      }
    }
  }),
  'm.transfer.target-not-active-member': ({ ms }) => ({
    ms: {
      transferOwnership: async (p) => {
        const result = await ms.transferOwnership(p)
        return result === 'target_not_member' ? 'not_found' : result
      }
    }
  }),
  'm.removeAll.every-status-and-workspace': ({ ms }) => ({
    ms: {
      removeAllForUser: async (p) => {
        const result = await ms.removeAllForUser(p)
        return result.result === 'ok' ? { ...result, removed: result.removed.slice(1) } : result
      }
    }
  }),
  'm.removeAll.sole-owner-blocks-names-ids-writes-nothing': ({ ms }) => ({
    ms: { removeAllForUser: (p) => ms.removeAllForUser({ ...p, ownerRole: NONE }) }
  }),
  'm.removeAll.pending-deletion-does-not-block': ({ ms }) => ({
    ms: {
      removeAllForUser: async (p) => {
        const sole = await ms.listSoleOwned({ ...p, limit: 100 })
        return sole.items.length > 0
          ? { result: 'last_owner', workspaceIds: sole.items.map((w) => w.id) }
          : ms.removeAllForUser(p)
      }
    }
  }),
  'm.removeAll.stays-in-tenant': ({ ws, ms }) => {
    const known: WorkspaceRef[] = []
    return {
      ws: recording(ws, known),
      ms: {
        removeAllForUser: async (p) => {
          const removed = []
          for (const tenantId of new Set(known.map((k) => k.tenantId))) {
            const result = await ms.removeAllForUser({ ...p, tenantId })
            if (result.result === 'ok') removed.push(...result.removed)
          }
          return { result: 'ok', removed }
        }
      }
    }
  },
  'm.countOwned.counts-pending-and-suspended-workspaces-not-deleted': ({ ms }) => ({
    ms: { countOwned: async (p) => (await ms.countOwned(p)) + 1 }
  }),
  'm.listSoleOwned.excludes-co-owned-and-deleted': ({ ms }) => ({
    ms: {
      listSoleOwned: async (p) => {
        const mine = await ms.listForUser({ tenantId: p.tenantId, userId: p.userId, limit: 100 })
        const owned = mine.items.filter((m) => m.role === p.ownerRole)
        return { items: owned.map((m) => m.workspace), nextCursor: null }
      }
    }
  }),
  'm.listSoleOwned.same-instant-pages': ({ ms }) => ({
    ms: { listSoleOwned: tiedInstants((p) => ms.listSoleOwned(p)) }
  }),
  'm.listSoleOwned.order-and-pages': ({ ms }) => ({
    ms: { listSoleOwned: async (p) => reversed(await ms.listSoleOwned(p)) }
  }),
  'm.cursors.another-list-restarts': ({ ms }) => ({
    ms: {
      listForUser: positionalCursors((p) => ms.listForUser(p)),
      listSoleOwned: positionalCursors((p) => ms.listSoleOwned(p))
    }
  }),
  'm.listSoleOwned.bad-cursor-restarts': ({ ms }) => ({
    ms: { listSoleOwned: strictCursors((p) => ms.listSoleOwned(p)) }
  }),
  'm.listSoleOwned.cursor-bound-to-exclusion': ({ ms }) => ({
    ms: { listSoleOwned: exclusionBlindCursors((p) => ms.listSoleOwned(p)) }
  }),
  'm.lastActive.round-trip': () => ({ ms: { setLastActiveWorkspaceId: async () => undefined } })
}

/** Mutants that break a rule only under concurrency. */
export const raceMutants: Record<string, Mutant> = {
  'm.concurrent.mutual-demotion-keeps-an-owner': (ports) => ({ ms: racyChangeRole(ports) }),
  'm.concurrent.co-owners-leave-keep-an-owner': (ports) => ({ ms: racyRemove(ports) }),
  'm.concurrent.removeAll-co-owners-keep-an-owner': (ports) => ({ ms: racyRemoveAll(ports) }),
  'm.concurrent.transfer-vs-removal': (ports) => ({ ms: racyRemove(ports) }),
  'm.concurrent.double-transfer-applies-once': (ports) => ({ ms: racyTransfer(ports) }),
  'm.concurrent.expected-role-applies-once': (ports) => ({ ms: racyChangeRole(ports) }),
  'm.concurrent.removal-vs-role-change': (ports) => ({ ms: racyRemove(ports) })
}

/** Owned workspaces of one status, counted the way a store that mishandles that status would. */
const withoutStatus =
  (status: string): Mutant =>
  ({ ms }) => ({
    ms: {
      countOwned: async (p) => {
        const sole = await ms.listSoleOwned({ ...p, ownerRole: p.ownerRole, limit: 100 })
        return (await ms.countOwned(p)) - sole.items.filter((w) => w.status === status).length
      }
    }
  })

/**
 * Further broken stores for a case, keyed `<case name>#<variant>`: a case that tells several
 * things apart is shown failing once for each of them.
 */
export const variantMutants: Record<string, Mutant> = {
  'm.removeAll.sole-owner-blocks-names-ids-writes-nothing#suspended-does-not-block': ({ ms }) => ({
    ms: {
      removeAllForUser: async (p) => {
        const result = await ms.removeAllForUser(p)
        if (result.result !== 'last_owner') return result
        const sole = await ms.listSoleOwned({ ...p, limit: 100 })
        const suspended = new Set(
          sole.items.filter((w) => w.status === 'suspended').map((w) => w.id)
        )
        return { ...result, workspaceIds: result.workspaceIds.filter((id) => !suspended.has(id)) }
      }
    }
  }),
  'm.listSoleOwned.excludes-co-owned-and-deleted#suspended-is-excluded': ({ ms }) => ({
    ms: {
      listSoleOwned: async (p) => {
        const page = await ms.listSoleOwned(p)
        return { ...page, items: page.items.filter((w) => w.status !== 'suspended') }
      }
    }
  }),
  'm.lastActive.round-trip#keyed-by-user-alone': ({ ms }) => {
    const tenants = new Map<string, string>()
    return {
      ms: {
        setLastActiveWorkspaceId: async (p) => {
          tenants.set(p.userId, p.tenantId)
          await ms.setLastActiveWorkspaceId?.(p)
        },
        getLastActiveWorkspaceId: async (ref) =>
          (await ms.getLastActiveWorkspaceId?.({
            ...ref,
            tenantId: tenants.get(ref.userId) ?? ref.tenantId
          })) ?? null
      }
    }
  },
  'm.countOwned.counts-pending-and-suspended-workspaces-not-deleted#deleted-is-counted': ({
    ms
  }) => ({
    ms: { countOwned: async (p) => (await ms.countOwned(p)) + 1 }
  }),
  'm.countOwned.counts-pending-and-suspended-workspaces-not-deleted#pending-is-not-counted':
    withoutStatus('pending_deletion'),
  'm.countOwned.counts-pending-and-suspended-workspaces-not-deleted#suspended-is-not-counted':
    withoutStatus('suspended')
}

/** Every mutant, by the name of the case it breaks. */
export const allMutants: Record<string, Mutant> = {
  ...workspaceMutants,
  ...membershipMutants,
  ...ownerMutants,
  ...raceMutants
}
