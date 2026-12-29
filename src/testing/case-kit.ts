/**
 * @fileoverview What every conformance case is written with: assertions, the skip signal, audit
 * event builders and the `CaseKit` that arranges fresh tenants, workspaces and users through the
 * ports under test.
 *
 * @layer Testing
 */

import { setTimeout as sleep } from 'node:timers/promises'

import type { ActingMember } from '../server/interfaces/acting-member.interface'
import type {
  AccountRemovalAudit,
  AuthMembership,
  IMembershipRepository
} from '../server/interfaces/membership-repository.interface'
import type { WorkspaceAuditEvent } from '../server/interfaces/workspace-audit.interface'
import type {
  AuthWorkspace,
  IWorkspaceRepository,
  WorkspaceRef,
  WorkspaceStatus
} from '../server/interfaces/workspace-repository.interface'
import type { WorkspacePortAdapter, WorkspacePortHooks } from './workspace-conformance.types'

/** The name every arranged workspace is created with. */
export const WORKSPACE_NAME = 'Conformance'

/** A name the workspace is never created with, for a rename the case expects to be refused. */
export const OTHER_NAME = 'Renamed'

/**
 * Thrown by a case that needs an arrange hook the adapter does not provide, while `requireAll` is
 * off. `runWorkspacePortConformance` reports it as skipped; a runner that calls a case directly
 * sees an ordinary thrown error.
 */
export class WorkspaceCaseSkipped extends Error {
  /** @param hook - The hook the case needs. */
  constructor(hook: string) {
    super(`needs \`${hook}\``)
    this.name = 'WorkspaceCaseSkipped'
  }
}

/** How a started operation ended. */
type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown }

/** Waits for the operation and reports how it ended, so a late rejection is never left unhandled. */
async function settle<T>(operation: Promise<T>): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await operation }
  } catch (error) {
    return { ok: false, error }
  }
}

/** The value of an outcome, or the error that ended it. */
function unwrap<T>(outcome: Outcome<T>): T {
  if (!outcome.ok) throw outcome.error
  return outcome.value
}

/**
 * Waits for two operations that are already running. Both are started before either is awaited,
 * which is what makes them race. The kit reads no global `Promise` static, which a test runner may
 * have replaced.
 *
 * @param started - The two running operations.
 * @returns Their answers, in the order given; the first rejection is rethrown.
 */
export async function together<A, B>(started: readonly [Promise<A>, Promise<B>]): Promise<[A, B]> {
  const settled = [settle(started[0]), settle(started[1])] as const
  const first = await settled[0]
  const second = await settled[1]
  return [unwrap(first), unwrap(second)]
}

/** Renders a value for a failure message. */
function show(value: unknown): string {
  return String(JSON.stringify(value))
}

/**
 * Fails the case when two values differ.
 *
 * @param actual - What the port answered.
 * @param expected - What the rule requires.
 * @param what - The sentence that names the check.
 */
export function expectEqual(actual: unknown, expected: unknown, what: string): void {
  if (show(actual) !== show(expected)) {
    throw new Error(`${what}: expected ${show(expected)}, got ${show(actual)}`)
  }
}

/**
 * Fails the case when a condition is false.
 *
 * @param condition - What the rule requires to hold.
 * @param what - The sentence that names the check.
 */
export function expectTrue(condition: boolean, what: string): void {
  if (!condition) throw new Error(`${what}: expected it to hold`)
}

/** The `cursor` property of a list call, left out when there is none. */
export const cur = (cursor: string | undefined): { cursor?: string } =>
  cursor === undefined ? {} : { cursor }

/** A fresh identifier, in the format the library generates for workspaces. */
export const freshId = (): string => globalThis.crypto.randomUUID()

const SOME_YEARS_AHEAD = 4_102_444_800_000

/** The time an audit event is stamped with. */
const stamp = (): string => new Date().toISOString()

/** The audit event builders; the kit does not check the events a port stores. */
export const audit = {
  /** `workspace.created`, `workspace.renamed` or a status event, for a workspace. */
  workspace: (
    ref: WorkspaceRef,
    actor: string | null,
    type:
      | 'workspace.created'
      | 'workspace.renamed'
      | 'workspace.deletion_scheduled' = 'workspace.created'
  ): WorkspaceAuditEvent => ({ ...ref, actorUserId: actor, at: stamp(), type }),
  /** `invitation.accepted`, the event a joining member leaves. */
  joined: (ref: WorkspaceRef, userId: string, role: string): WorkspaceAuditEvent => ({
    ...ref,
    actorUserId: userId,
    at: stamp(),
    type: 'invitation.accepted',
    email: `${userId}@example.test`,
    role,
    userId
  }),
  /** `member.role_changed`. */
  roleChanged: (
    ref: WorkspaceRef,
    actor: string,
    userId: string,
    from: string,
    to: string
  ): WorkspaceAuditEvent => ({
    ...ref,
    actorUserId: actor,
    at: stamp(),
    type: 'member.role_changed',
    userId,
    from,
    to
  }),
  /** `member.removed`, or `member.left` when the member is the actor. */
  removed: (ref: WorkspaceRef, actor: string, userId: string): WorkspaceAuditEvent => ({
    ...ref,
    actorUserId: actor,
    at: stamp(),
    type: actor === userId ? 'member.left' : 'member.removed',
    userId
  }),
  /** `ownership.transferred`. */
  transferred: (ref: WorkspaceRef, from: string, to: string): WorkspaceAuditEvent => ({
    ...ref,
    actorUserId: from,
    at: stamp(),
    type: 'ownership.transferred',
    fromUserId: from,
    toUserId: to
  }),
  /** The event template of an account removal. */
  accountRemoval: (tenantId: string, userId: string): AccountRemovalAudit => ({
    type: 'member.removed',
    tenantId,
    actorUserId: userId,
    userId,
    at: stamp()
  })
}

/** A workspace a case arranged, with its owner. */
export interface ArrangedWorkspace {
  /** The tenant and workspace ids. */
  ref: WorkspaceRef
  /** The creator, who holds the owner role. */
  ownerId: string
  /** The workspace as `createWithOwner` returned it. */
  workspace: AuthWorkspace
}

/**
 * What a case can need from the adapter besides the required ports: an arrange hook, or the two
 * optional last-active methods. The case is skipped when the adapter does not provide it.
 */
export type HookName =
  'suspendMembership' | 'enforcesOwnerCap' | 'lastActiveWorkspace' | 'countForWorkspace'

/** What a case is written with: fresh ids, arranged state and the ports. */
export interface CaseKit {
  /** The tenant this case owns; no other case uses it. */
  tenantId: string
  /** The owner role. */
  ownerRole: string
  /** The role below it. */
  memberRole: string
  /** The workspace port. */
  ws: IWorkspaceRepository
  /** The membership port. */
  ms: IMembershipRepository
  /** Whether the adapter provides a hook. */
  has: (hook: HookName) => boolean
  /** Throws {@link WorkspaceCaseSkipped}, or a failure under `requireAll`, when a hook is absent. */
  need: (hook: HookName) => void
  /** A fresh user id, or the one given, prepared through the `prepareUser` hook for the tenant. */
  user: (tenantId?: string, userId?: string) => Promise<string>
  /**
   * A fresh workspace with a fresh owner, through `createWithOwner`. A workspace id is unique only inside its
   * tenant, so `workspaceId` may name an id another tenant holds.
   * The kit cannot force two workspaces into the same instant; `w.list.pages-cover-all` checks the tie order
   * only when the host's clock produces one.
   */
  workspace: (opts?: {
    ownerId?: string
    tenantId?: string
    workspaceId?: string
  }) => Promise<ArrangedWorkspace>
  /** A member added through `create`: a fresh user unless `userId` names one. */
  join: (ref: WorkspaceRef, role?: string, userId?: string) => Promise<string>
  /** Suspends a membership through the hook; call {@link CaseKit.need} first. */
  suspend: (ref: WorkspaceRef, userId: string) => Promise<void>
  /** A fresh member whose membership is then suspended through the hook. */
  joinSuspended: (ref: WorkspaceRef, role?: string) => Promise<string>
  /** Moves a workspace between statuses through `updateStatus`, expecting `ok`. */
  setStatus: (
    ref: WorkspaceRef,
    from: WorkspaceStatus,
    to: WorkspaceStatus,
    scheduledAt?: Date | null
  ) => Promise<void>
  /** The member's role, or `null` when there is no membership. */
  roleOf: (ref: WorkspaceRef, userId: string) => Promise<string | null>
  /** Every membership of a workspace, read through `listForWorkspace` in pages. */
  members: (ref: WorkspaceRef) => Promise<AuthMembership[]>
  /** The ids of the active owners of a workspace. */
  owners: (ref: WorkspaceRef) => Promise<string[]>
  /** The actor argument for a member judged at a role. */
  acting: (userId: string, role?: string) => ActingMember
  /** Waits long enough for the next write to carry a later instant. */
  pause: () => Promise<void>
}

/** The unlimited cap the kit passes when a case is not about the cap. */
const NO_CAP = 1_000_000

/** Builds the `user` and `has`/`need` helpers of a kit. */
function userHelpers(
  adapter: WorkspacePortAdapter,
  tenant: string,
  requireAll: boolean
): Pick<CaseKit, 'has' | 'need' | 'user'> {
  const hooks: WorkspacePortHooks = adapter.hooks ?? {}
  const has = (hook: HookName): boolean => {
    if (hook === 'countForWorkspace') return adapter.memberships.countForWorkspace !== undefined
    return hook === 'lastActiveWorkspace'
      ? adapter.memberships.getLastActiveWorkspaceId !== undefined &&
          adapter.memberships.setLastActiveWorkspaceId !== undefined
      : Boolean(hooks[hook as keyof WorkspacePortHooks])
  }
  return {
    has,
    need: (hook): void => {
      if (has(hook)) return
      if (requireAll) throw new Error(`the adapter does not provide \`${hook}\``)
      throw new WorkspaceCaseSkipped(hook)
    },
    user: async (tenantId = tenant, userId = freshId()): Promise<string> => {
      await hooks.prepareUser?.({ tenantId, userId })
      return userId
    }
  }
}

/** Builds the arranging helpers of a kit. */
function arrangeHelpers(
  a: WorkspacePortAdapter,
  base: Pick<CaseKit, 'tenantId' | 'user'>
): Pick<CaseKit, 'workspace' | 'join' | 'suspend' | 'joinSuspended' | 'setStatus'> {
  const join: CaseKit['join'] = async (ref, role = a.memberRole, existing) => {
    const userId = existing ?? (await base.user(ref.tenantId))
    const params = { ...ref, userId, role, invitedByUserId: null }
    const result = await a.memberships.create({ ...params, audit: audit.joined(ref, userId, role) })
    if (result !== 'ok') throw new Error(`arranging a member: create answered '${result}'`)
    return userId
  }
  return {
    join,
    workspace: async (opts = {}): Promise<ArrangedWorkspace> => {
      const tenantId = opts.tenantId ?? base.tenantId
      const ownerId = opts.ownerId ?? (await base.user(tenantId))
      const ref = { tenantId, workspaceId: opts.workspaceId ?? freshId() }
      const result = await a.workspaces.createWithOwner({
        ...ref,
        name: WORKSPACE_NAME,
        ownerUserId: ownerId,
        ownerRole: a.ownerRole,
        maxWorkspacesPerUser: NO_CAP,
        audit: audit.workspace(ref, ownerId)
      })
      if (result.status !== 'created') throw new Error('arranging a workspace: limit_reached')
      return { ref, ownerId, workspace: result.workspace }
    },
    suspend: async (ref, userId): Promise<void> => {
      await a.hooks?.suspendMembership?.({ ...ref, userId })
    },
    joinSuspended: async (ref, role): Promise<string> => {
      const userId = await join(ref, role)
      await a.hooks?.suspendMembership?.({ ...ref, userId })
      return userId
    },
    setStatus: async (ref, from, to, scheduledAt = null): Promise<void> => {
      const result = await a.workspaces.updateStatus({
        ...ref,
        status: to,
        expectedStatus: from,
        deletionScheduledAt: scheduledAt,
        audit: audit.workspace(ref, null, 'workspace.deletion_scheduled')
      })
      if (result !== 'ok') throw new Error(`arranging a status: updateStatus answered '${result}'`)
    }
  }
}

/** Builds the reading helpers of a kit. */
function readHelpers(a: WorkspacePortAdapter): Pick<CaseKit, 'roleOf' | 'members' | 'owners'> {
  const members = async (ref: WorkspaceRef): Promise<AuthMembership[]> => {
    const all: AuthMembership[] = []
    let cursor: string | undefined
    do {
      const page = await a.memberships.listForWorkspace({ ...ref, limit: 100, ...cur(cursor) })
      all.push(...page.items)
      cursor = page.nextCursor ?? undefined
    } while (cursor !== undefined)
    return all
  }
  return {
    members,
    roleOf: async (ref, userId) => (await a.memberships.find({ ...ref, userId }))?.role ?? null,
    owners: async (ref) =>
      (await members(ref))
        .filter((m) => m.status === 'active' && m.role === a.ownerRole)
        .map((m) => m.userId)
  }
}

/**
 * Builds the kit one case uses, over a tenant no other case shares.
 *
 * @param adapter - The ports under test and the role names.
 * @param requireAll - Whether a missing hook fails the case instead of skipping it.
 * @returns The kit.
 */
export function makeCaseKit(adapter: WorkspacePortAdapter, requireAll: boolean): CaseKit {
  const tenantId = freshId()
  const base = userHelpers(adapter, tenantId, requireAll)
  return {
    tenantId,
    ownerRole: adapter.ownerRole,
    memberRole: adapter.memberRole,
    ws: adapter.workspaces,
    ms: adapter.memberships,
    ...base,
    ...arrangeHelpers(adapter, { tenantId, user: base.user }),
    ...readHelpers(adapter),
    acting: (userId, role = adapter.ownerRole) => ({ userId, expectedRole: role }),
    pause: () => sleep(3)
  }
}

/** A date well after any grace period the cases schedule, for deletion instants. */
export const farFuture = (offset: number): Date => new Date(SOME_YEARS_AHEAD + offset)

/**
 * Brings a fresh workspace to a status and reads it back, so a case never judges a workspace that
 * is not in the status it names.
 *
 * @param k - The kit of the case.
 * @param ref - A workspace in the `active` status.
 * @param status - The status the case needs.
 */
export async function moveTo(
  k: CaseKit,
  ref: WorkspaceRef,
  status: WorkspaceStatus
): Promise<void> {
  if (status === 'suspended') await k.setStatus(ref, 'active', status)
  if (status === 'deleted') await k.setStatus(ref, 'active', status)
  if (status === 'pending_deletion') await k.setStatus(ref, 'active', status, farFuture(7))
  const stored = await k.ws.findById(ref)
  expectEqual(stored?.status, status, 'the arranged workspace is in the status the case needs')
}

/**
 * A workspace the account owns, brought to a status.
 *
 * @param k - The kit of the case.
 * @param userId - The owner.
 * @param status - The status the case needs; `active` by default.
 * @returns The workspace.
 */
export async function ownedIn(
  k: CaseKit,
  userId: string,
  status: WorkspaceStatus = 'active'
): Promise<WorkspaceRef> {
  const { ref } = await k.workspace({ ownerId: userId })
  expectEqual(await k.roleOf(ref, userId), k.ownerRole, 'the arranged workspace is owned by them')
  await moveTo(k, ref, status)
  return ref
}
