/**
 * @fileoverview The rig the audit export specs share: an in-memory trail, the service on top of it and
 * the helpers that drain or refuse an export.
 *
 * @layer Test
 */

import { AuthException, WorkspaceAuditService } from '@bymax-one/nest-auth'
import type { AdminAuditEvent, IAuthHooks, StoredWorkspaceAuditEvent } from '@bymax-one/nest-auth'

import { workspaceOptions } from '../server/services/__tests__/workspace-service-harness'
import { AdminAuditRunner } from './admin-audit-runner'
import { AuthAuditExportService } from './audit-export.service'
import type { AuditExportResult } from './audit-export.service'

/** The fixed instant every spec reads as the present. */
export const NOW = new Date('2026-12-22T12:00:00.000Z')
/** A dashboard administrator of tenant `t1`, the owner of workspace `w1`. */
export const MEMBER = {
  plane: 'dashboard' as const,
  userId: 'u-admin',
  role: 'owner',
  tenantId: 't1'
}
/** A platform-plane actor, which the workspace method refuses and the platform method accepts. */
export const PLATFORM = { plane: 'platform' as const, userId: 'p1', role: 'root' }
/** An address planted in the trail to prove it never reaches an event or a refusal. */
export const SECRET_ADDRESS = 'planted.invitee@example.com'

/** One trail row; ids sort ascending with `n`, times descend with it unless given. */
export function row(
  n: number,
  over: Partial<StoredWorkspaceAuditEvent> & { tenantId?: string; workspaceId?: string } = {}
): StoredWorkspaceAuditEvent {
  return {
    tenantId: 't1',
    workspaceId: 'w1',
    id: `e${String(n).padStart(5, '0')}`,
    at: new Date(NOW.getTime() - 60_000 - n * 1000).toISOString(),
    type: 'member.removed',
    actorUserId: 'a',
    userId: 'b',
    ...over
  } as StoredWorkspaceAuditEvent
}

/** The arguments the in-memory store receives from a list call. */
export interface Query {
  tenantId?: string
  workspaceId?: string
  from: string
  to: string
  after?: { at: string; id: string; tenantId?: string }
  limit: number
}

/** An in-memory store that pages by keyset the way the contract says. */
export function store(rows: StoredWorkspaceAuditEvent[], withName = true): Record<string, unknown> {
  const sorted = (query: Query, scoped: boolean): StoredWorkspaceAuditEvent[] =>
    rows
      .filter((r) => r.at >= query.from && r.at < query.to)
      .filter(
        (r) => !scoped || (r.tenantId === query.tenantId && r.workspaceId === query.workspaceId)
      )
      .filter((r) => query.tenantId === undefined || r.tenantId === query.tenantId)
      .sort((a, b) => (a.at === b.at ? (a.id < b.id ? 1 : -1) : a.at < b.at ? 1 : -1))
  const page = (query: Query, scoped: boolean, decorate: boolean): unknown => {
    const all = sorted(query, scoped)
    const start =
      query.after === undefined
        ? 0
        : all.findIndex(
            (r) =>
              r.at < (query.after as { at: string }).at ||
              (r.at === (query.after as { at: string }).at &&
                r.id < (query.after as { id: string }).id)
          )
    const from = start < 0 ? all.length : start
    const items = all.slice(from, from + query.limit)
    return Promise.resolve({
      items: decorate ? items.map((r) => ({ ...r, workspaceName: 'Acme' })) : items,
      nextCursor: from + query.limit < all.length ? 'more' : null
    })
  }
  return {
    list: jest.fn((q: Query) => page(q, true, false)),
    ...(withName
      ? {
          listForTenant: jest.fn((q: Query) => page(q, false, true)),
          listAcrossTenants: jest.fn((q: Query) => page(q, false, true))
        }
      : {})
  }
}

/** What {@link rig} builds: the service and the doubles it was built from. */
interface Rig {
  service: AuthAuditExportService
  repository: Record<string, jest.Mock>
  events: AdminAuditEvent[]
  assert: jest.Mock
  trail: WorkspaceAuditService
}

/** What a spec changes about the rig; each omitted part takes the default of a wired host. */
export interface RigParts {
  rows?: StoredWorkspaceAuditEvent[]
  max?: number
  hook?: IAuthHooks['onAdminAction'] | null
  tenantPort?: boolean
  noAudit?: boolean
  noAccess?: boolean
  member?: { role: string }
}

/**
 * The export service on top of an in-memory trail, with the audit hook collecting its events and
 * the access check answering as the owner of `w1` unless a part says otherwise.
 */
export function rig(parts: RigParts = {}): Rig {
  const repository = store(parts.rows ?? [], parts.tenantPort !== false) as Record<
    string,
    jest.Mock
  >
  const events: AdminAuditEvent[] = []
  const hooks: IAuthHooks =
    parts.hook === null
      ? {}
      : {
          onAdminAction:
            parts.hook ??
            ((event: AdminAuditEvent): void => {
              events.push(event)
            })
        }
  const options = workspaceOptions(parts.max === undefined ? {} : { maxExportRows: parts.max })
  const users = {
    findById: jest.fn(({ id, tenantId }: { id: string; tenantId: string }) =>
      Promise.resolve({ id, tenantId, name: `Name ${id}`, email: `${id}@x.test` })
    )
  }
  const trail = new WorkspaceAuditService(repository as never, users as never, options)
  const assert = jest.fn().mockResolvedValue({
    tenantId: 't1',
    workspaceId: 'w1',
    userId: 'u-admin',
    role: parts.member?.role ?? 'owner'
  })
  const service = new AuthAuditExportService(
    new AdminAuditRunner(hooks),
    options,
    parts.noAudit === true ? undefined : trail,
    parts.noAccess === true ? undefined : ({ assertStillAuthorized: assert } as never)
  )
  return { service, repository, events, assert, trail }
}

/** Every row and the returned result of an export. */
export async function drain<R>(
  iterator: AsyncGenerator<R, AuditExportResult, undefined>
): Promise<{ rows: R[]; result: AuditExportResult }> {
  const rows: R[] = []
  for (;;) {
    const step = await iterator.next()
    if (step.done === true) return { rows, result: step.value }
    rows.push(step.value)
  }
}

/** The code of the AuthException a call throws at once; anything else is rethrown. */
export function thrownCode(call: () => unknown): string {
  try {
    call()
  } catch (error) {
    if (error instanceof AuthException) {
      return (error.getResponse() as { error: { code: string } }).error.code
    }
    throw error
  }
  throw new Error('expected a refusal')
}

/** The code of the AuthException a pending call rejects with; anything else is rethrown. */
export async function rejectedCode(pending: Promise<unknown>): Promise<string> {
  try {
    await pending
  } catch (error) {
    if (error instanceof AuthException) {
      return (error.getResponse() as { error: { code: string } }).error.code
    }
    throw error
  }
  throw new Error('expected a refusal')
}

/** The code of an AuthException thrown now or on the first pull. */
export async function codeOf(
  make: () => AsyncGenerator<unknown, unknown, undefined>
): Promise<string> {
  try {
    await make().next()
  } catch (error) {
    if (error instanceof AuthException) {
      return (error.getResponse() as { error: { code: string } }).error.code
    }
    throw error
  }
  throw new Error('expected a refusal')
}

/** The workspace call every spec starts from: tenant `t1`, workspace `w1`, its owner. */
export const WS = { tenantId: 't1', workspaceId: 'w1', actor: MEMBER }

describe('the audit export rig', () => {
  // The rows are dated from `NOW`, so the export window has to be measured against the same
  // instant and not against the wall clock.
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW })
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('should page its rows newest first by keyset', async () => {
    const { service } = rig({ rows: [row(1), row(2), row(3)] })

    const { rows } = await drain(service.exportWorkspaceAudit(WS))

    expect(rows.map((r) => r.id)).toEqual(['e00001', 'e00002', 'e00003'])
  })
})
