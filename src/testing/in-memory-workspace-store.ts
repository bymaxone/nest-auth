/**
 * @fileoverview An in-memory implementation of the workspace and membership ports, for tests and
 * as a reference for what a host's transactional repositories must answer.
 *
 * NOT FOR PRODUCTION: it keeps everything in process memory, loses it on restart and is not shared
 * between processes. It does not store the audit events it receives; the port requires a host to
 * persist each one in the same transaction as its change, and the conformance kit does not check
 * that. Every write runs to completion without awaiting anything, so each call is atomic with
 * respect to the others, the property a host gets from a database transaction.
 *
 * @layer Testing
 */

import type { ActingMember } from '../server/interfaces/acting-member.interface'
import type {
  AuthMembership,
  IMembershipRepository,
  MembershipPage,
  MembershipRef,
  MembershipWithWorkspace,
  RemovedMembership
} from '../server/interfaces/membership-repository.interface'
import type {
  AuthWorkspace,
  IWorkspaceRepository,
  WorkspaceRef,
  WorkspaceStatus
} from '../server/interfaces/workspace-repository.interface'

/** What a port method returns, for the explicit return types of the object literals below. */
type Reply<T, K extends keyof T> =
  NonNullable<T[K]> extends (...args: never[]) => infer R ? R : never

/** The state both repositories share. */
interface State {
  workspaces: Map<string, AuthWorkspace>
  members: Map<string, AuthMembership>
  lastActive: Map<string, string>
  now: () => Date
}

/** The two repositories, and the handles a test uses around them. */
export interface InMemoryWorkspaceStore {
  /** The workspace port. */
  workspaces: IWorkspaceRepository
  /** The membership port, including the optional last-active methods. */
  memberships: IMembershipRepository
  /** Forgets every workspace, membership and last-active record. */
  reset: () => Promise<void>
  /** Marks a membership `suspended`; the port has no method for it, a host does it with its own write. */
  suspendMembership: (ref: MembershipRef) => Promise<void>
}

const memberKey = (ref: MembershipRef): string =>
  JSON.stringify([ref.tenantId, ref.workspaceId, ref.userId])
const workspaceKey = (ref: WorkspaceRef): string => JSON.stringify([ref.tenantId, ref.workspaceId])

/** Two dates are equal when they are the same instant; `null` equals only `null`. */
function sameInstant(a: Date | null, b: Date | null): boolean {
  return a === null || b === null ? a === b : a.getTime() === b.getTime()
}

/** Whether the actor still holds the role the call was judged against, as an active member. */
function actorHolds(s: State, ref: WorkspaceRef, actor: ActingMember): boolean {
  const row = s.members.get(memberKey({ ...ref, userId: actor.userId }))
  return row?.status === 'active' && row.role === actor.expectedRole
}

/** The active holders of the owner role in one workspace. */
function activeOwners(s: State, ref: WorkspaceRef, ownerRole: string): AuthMembership[] {
  return [...s.members.values()].filter(
    (m) =>
      m.tenantId === ref.tenantId &&
      m.workspaceId === ref.workspaceId &&
      m.status === 'active' &&
      m.role === ownerRole
  )
}

/** Every membership of one account in one tenant. */
function membershipsOf(s: State, tenantId: string, userId: string): AuthMembership[] {
  return [...s.members.values()].filter((m) => m.tenantId === tenantId && m.userId === userId)
}

/** The key a page is ordered by: an instant, then an id. */
type PageKey = [number, string]

/** Orders two page keys, ascending. */
export function byKey(a: PageKey, b: PageKey): number {
  return a[0] - b[0] || Number(a[1] > b[1]) - Number(a[1] < b[1])
}

/**
 * Reads a cursor, which holds the list it was issued for and the key of the last row it returned.
 *
 * @returns The key to continue after, or `null` for a cursor that is malformed or was issued for
 *   another list, which restarts the list instead of widening it.
 */
function readCursor(cursor: string | undefined, scope: string): PageKey | null {
  if (cursor === undefined) return null
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (!Array.isArray(parsed) || parsed.length !== 3) return null
    const [issuedFor, at, id] = parsed as unknown[]
    return issuedFor === scope && typeof at === 'number' && typeof id === 'string' ? [at, id] : null
  } catch {
    return null
  }
}

/** The scope of a cursor: the list it pages and the ids that narrow it, so no list takes another's. */
const scopeOf = (
  list: 'listForUser' | 'listForWorkspace' | 'listSoleOwned',
  ...ids: string[]
): string => JSON.stringify([list, ...ids])

/** One keyset page of rows, ordered ascending by `keyOf`, for the list named by `scope`. */
function pageOf<T>(
  rows: T[],
  keyOf: (row: T) => PageKey,
  scope: string,
  cursor: string | undefined,
  limit: number
): MembershipPage<T> {
  const after = readCursor(cursor, scope)
  const ordered = [...rows].sort((a, b) => byKey(keyOf(a), keyOf(b)))
  const rest = after === null ? ordered : ordered.filter((row) => byKey(keyOf(row), after) > 0)
  const items = rest.slice(0, limit)
  const last = items[items.length - 1]
  const [at, id] = last === undefined ? [0, ''] : keyOf(last)
  const nextCursor =
    rest.length > items.length
      ? Buffer.from(JSON.stringify([scope, at, id])).toString('base64url')
      : null
  return { items, nextCursor }
}

const copyWorkspace = (w: AuthWorkspace): AuthWorkspace => ({
  ...w,
  createdAt: new Date(w.createdAt),
  deletionScheduledAt: w.deletionScheduledAt && new Date(w.deletionScheduledAt)
})
const copyMember = (m: AuthMembership): AuthMembership => ({
  ...m,
  createdAt: new Date(m.createdAt),
  updatedAt: new Date(m.updatedAt)
})

/** Stores a new workspace and its first owner. */
function insertWorkspace(
  s: State,
  p: Parameters<IWorkspaceRepository['createWithOwner']>[0]
): AuthWorkspace {
  const workspace: AuthWorkspace = {
    id: p.workspaceId,
    tenantId: p.tenantId,
    name: p.name,
    status: 'active',
    createdAt: s.now(),
    deletionScheduledAt: null
  }
  s.workspaces.set(workspaceKey(p), workspace)
  s.members.set(memberKey({ ...p, userId: p.ownerUserId }), {
    tenantId: p.tenantId,
    workspaceId: p.workspaceId,
    userId: p.ownerUserId,
    role: p.ownerRole,
    status: 'active',
    invitedByUserId: null,
    createdAt: s.now(),
    updatedAt: s.now()
  })
  return workspace
}

/** The workspace port over the shared state. */
function workspacePort(s: State): IWorkspaceRepository {
  return {
    createWithOwner: async (p): Reply<IWorkspaceRepository, 'createWithOwner'> => {
      const owned = countOwned(s, p.tenantId, p.ownerUserId, p.ownerRole)
      if (p.maxWorkspacesPerUser > 0 && owned >= p.maxWorkspacesPerUser)
        return { status: 'limit_reached' }
      const workspace = insertWorkspace(s, p)
      return { status: 'created', workspace: copyWorkspace(workspace) }
    },
    findById: async (ref): Reply<IWorkspaceRepository, 'findById'> => {
      const row = s.workspaces.get(workspaceKey(ref))
      return row === undefined ? null : copyWorkspace(row)
    },
    rename: async (p): Reply<IWorkspaceRepository, 'rename'> => {
      const row = s.workspaces.get(workspaceKey(p))
      if (row === undefined || !actorHolds(s, p, p.actor)) return 'actor_changed'
      s.workspaces.set(workspaceKey(p), { ...row, name: p.name })
      return 'ok'
    },
    updateStatus: async (p): Reply<IWorkspaceRepository, 'updateStatus'> => {
      if (p.actor !== undefined && !actorHolds(s, p, p.actor)) return 'actor_changed'
      const row = s.workspaces.get(workspaceKey(p))
      if (row === undefined) return 'not_found'
      const instantDiffers =
        p.expectedDeletionScheduledAt !== undefined &&
        !sameInstant(row.deletionScheduledAt, p.expectedDeletionScheduledAt)
      if (row.status !== p.expectedStatus || instantDiffers) return 'status_conflict'
      s.workspaces.set(workspaceKey(p), {
        ...row,
        status: p.status,
        deletionScheduledAt: p.deletionScheduledAt
      })
      return 'ok'
    }
  }
}

/** How many workspaces the account owns as an active owner, `deleted` ones excluded. */
function countOwned(s: State, tenantId: string, userId: string, ownerRole: string): number {
  return membershipsOf(s, tenantId, userId).filter(
    (m) =>
      m.status === 'active' &&
      m.role === ownerRole &&
      s.workspaces.get(workspaceKey(m))?.status !== 'deleted'
  ).length
}

/** One page of the workspaces the account is the only active owner of. */
function soleOwnedPage(
  s: State,
  p: Parameters<IMembershipRepository['listSoleOwned']>[0]
): Awaited<ReturnType<IMembershipRepository['listSoleOwned']>> {
  const left = new Set<WorkspaceStatus>(['deleted', ...(p.excludeStatuses ?? [])])
  const sole = membershipsOf(s, p.tenantId, p.userId).flatMap((m) => {
    const workspace = s.workspaces.get(workspaceKey(m))
    const mine = m.status === 'active' && m.role === p.ownerRole
    if (workspace === undefined || !mine || left.has(workspace.status)) return []
    return activeOwners(s, m, p.ownerRole).length === 1 ? [copyWorkspace(workspace)] : []
  })
  const scope = scopeOf('listSoleOwned', p.tenantId, p.userId, JSON.stringify([...left].sort()))
  return pageOf(sole, (w) => [w.createdAt.getTime(), w.id], scope, p.cursor, p.limit)
}

/** The read half of the membership port. */
type MembershipReads = Pick<
  IMembershipRepository,
  | 'find'
  | 'countOwned'
  | 'listForUser'
  | 'listForWorkspace'
  | 'listSoleOwned'
  | 'countForWorkspace'
  | 'getLastActiveWorkspaceId'
  | 'setLastActiveWorkspaceId'
>

/** The membership port's reads. */
function membershipReads(s: State): MembershipReads {
  return {
    find: async (ref): Reply<IMembershipRepository, 'find'> => {
      const row = s.members.get(memberKey(ref))
      return row === undefined ? null : copyMember(row)
    },
    countOwned: async (p): Reply<IMembershipRepository, 'countOwned'> =>
      countOwned(s, p.tenantId, p.userId, p.ownerRole),
    listForUser: async (p): Reply<IMembershipRepository, 'listForUser'> => {
      const mine = membershipsOf(s, p.tenantId, p.userId).flatMap((m) => {
        const workspace = s.workspaces.get(workspaceKey(m))
        return m.status === 'active' && workspace?.status === 'active'
          ? [{ ...copyMember(m), workspace: copyWorkspace(workspace) }]
          : []
      })
      const scope = scopeOf('listForUser', p.tenantId, p.userId)
      return pageOf<MembershipWithWorkspace>(
        mine,
        (m) => [m.createdAt.getTime(), m.workspaceId],
        scope,
        p.cursor,
        p.limit
      )
    },
    listForWorkspace: async (p): Reply<IMembershipRepository, 'listForWorkspace'> => {
      const rows = [...s.members.values()]
        .filter((m) => m.tenantId === p.tenantId && m.workspaceId === p.workspaceId)
        .map(copyMember)
      const scope = scopeOf('listForWorkspace', p.tenantId, p.workspaceId)
      return pageOf(rows, (m) => [m.createdAt.getTime(), m.userId], scope, p.cursor, p.limit)
    },
    listSoleOwned: async (p): Reply<IMembershipRepository, 'listSoleOwned'> => soleOwnedPage(s, p),
    countForWorkspace: async (ref): Reply<IMembershipRepository, 'countForWorkspace'> =>
      [...s.members.values()].filter(
        (m) =>
          m.tenantId === ref.tenantId && m.workspaceId === ref.workspaceId && m.status === 'active'
      ).length,
    getLastActiveWorkspaceId: async (
      ref
    ): Reply<IMembershipRepository, 'getLastActiveWorkspaceId'> =>
      s.lastActive.get(JSON.stringify([ref.tenantId, ref.userId])) ?? null,
    setLastActiveWorkspaceId: async (
      p
    ): Reply<IMembershipRepository, 'setLastActiveWorkspaceId'> => {
      s.lastActive.set(JSON.stringify([p.tenantId, p.userId]), p.workspaceId)
    }
  }
}

/** Removes one membership, applying the last-owner rule. */
function removeRow(s: State, row: AuthMembership, ownerRole: string): 'ok' | 'last_owner' {
  if (removeWouldOrphan(s, row, ownerRole)) return 'last_owner'
  s.members.delete(memberKey(row))
  return 'ok'
}

/** The single-row write half of the membership port. */
type MembershipWrites = Pick<IMembershipRepository, 'create' | 'changeRole' | 'remove'>

/** The membership port's writes that change one membership. */
function membershipWrites(s: State): MembershipWrites {
  return {
    create: async (p): Reply<IMembershipRepository, 'create'> => {
      if (!s.workspaces.has(workspaceKey(p))) return 'workspace_not_found'
      if (s.members.has(memberKey(p))) return 'already_member'
      const at = s.now()
      s.members.set(memberKey(p), {
        tenantId: p.tenantId,
        workspaceId: p.workspaceId,
        userId: p.userId,
        role: p.role,
        status: 'active',
        invitedByUserId: p.invitedByUserId,
        createdAt: at,
        updatedAt: at
      })
      return 'ok'
    },
    changeRole: async (p): Reply<IMembershipRepository, 'changeRole'> => {
      if (!actorHolds(s, p, p.actor)) return 'actor_changed'
      const row = s.members.get(memberKey(p))
      if (row?.status !== 'active' || row.role !== p.expectedRole) return 'not_found'
      const demotesOwner = row.role === p.ownerRole && p.role !== p.ownerRole
      if (demotesOwner && activeOwners(s, p, p.ownerRole).length === 1) return 'last_owner'
      s.members.set(memberKey(p), { ...row, role: p.role, updatedAt: s.now() })
      return 'ok'
    },
    remove: async (p): Reply<IMembershipRepository, 'remove'> => {
      if (p.actor !== undefined && !actorHolds(s, p, p.actor)) return 'actor_changed'
      const row = s.members.get(memberKey(p))
      if (row === undefined) return 'not_found'
      const judged =
        p.expectedRole === undefined || (row.status === 'active' && row.role === p.expectedRole)
      return judged ? removeRow(s, row, p.ownerRole) : 'not_found'
    }
  }
}

/** The multi-row write half of the membership port. */
type MembershipBulkWrites = Pick<IMembershipRepository, 'transferOwnership' | 'removeAllForUser'>

/** The membership port's writes that span a workspace or an account. */
function membershipBulkWrites(s: State): MembershipBulkWrites {
  return {
    transferOwnership: async (p): Reply<IMembershipRepository, 'transferOwnership'> => {
      const from = s.members.get(memberKey({ ...p, userId: p.fromUserId }))
      if (from?.status !== 'active' || from.role !== p.ownerRole) return 'not_found'
      const to = s.members.get(memberKey({ ...p, userId: p.toUserId }))
      if (to?.status !== 'active') return 'target_not_member'
      const at = s.now()
      s.members.set(memberKey(to), { ...to, role: p.ownerRole, updatedAt: at })
      if (p.demoteFromTo !== null && from.userId !== to.userId) {
        s.members.set(memberKey(from), { ...from, role: p.demoteFromTo, updatedAt: at })
      }
      return 'ok'
    },
    removeAllForUser: async (p): Reply<IMembershipRepository, 'removeAllForUser'> => {
      const mine = membershipsOf(s, p.tenantId, p.userId)
      const blocking = mine.filter((m) => {
        const status = s.workspaces.get(workspaceKey(m))?.status
        const live = status !== 'pending_deletion' && status !== 'deleted'
        return live && removeWouldOrphan(s, m, p.ownerRole)
      })
      if (blocking.length > 0) {
        return { result: 'last_owner', workspaceIds: blocking.map((m) => m.workspaceId) }
      }
      const removed: RemovedMembership[] = mine.map((m) => ({
        workspaceId: m.workspaceId,
        role: m.role
      }))
      for (const m of mine) s.members.delete(memberKey(m))
      return { result: 'ok', removed }
    }
  }
}

/** Whether deleting this membership would leave its workspace without an active owner. */
function removeWouldOrphan(s: State, row: AuthMembership, ownerRole: string): boolean {
  return (
    row.status === 'active' &&
    row.role === ownerRole &&
    activeOwners(s, row, ownerRole).length === 1
  )
}

/**
 * Creates an empty in-memory implementation of the workspace and membership ports.
 *
 * NOT FOR PRODUCTION; see the file header. The audit events the ports receive are not stored.
 *
 * @returns The two repositories, `reset` and `suspendMembership`.
 *
 * @example
 * const store = createInMemoryWorkspaceStore()
 * const report = await runWorkspacePortConformance({
 *   workspaces: store.workspaces,
 *   memberships: store.memberships,
 *   ownerRole: 'owner',
 *   memberRole: 'member',
 *   reset: store.reset,
 *   hooks: { suspendMembership: store.suspendMembership, enforcesOwnerCap: true }
 * })
 */
export function createInMemoryWorkspaceStore(): InMemoryWorkspaceStore {
  let lastTick = 0
  const state: State = {
    workspaces: new Map(),
    members: new Map(),
    lastActive: new Map(),
    now: () => {
      lastTick = Math.max(Date.now(), lastTick + 1)
      return new Date(lastTick)
    }
  }
  return {
    workspaces: workspacePort(state),
    memberships: {
      ...membershipReads(state),
      ...membershipWrites(state),
      ...membershipBulkWrites(state)
    },
    reset: async (): Promise<void> => {
      state.workspaces.clear()
      state.members.clear()
      state.lastActive.clear()
    },
    suspendMembership: async (ref): Promise<void> => {
      const row = state.members.get(memberKey(ref))
      if (row === undefined) throw new Error('No such membership to suspend')
      state.members.set(memberKey(ref), { ...row, status: 'suspended' })
    }
  }
}
