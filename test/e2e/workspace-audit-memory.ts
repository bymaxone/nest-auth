/**
 * @fileoverview An in-memory workspace audit repository for the e2e suites: it keeps what it is
 * given, filters by the window and the filters the library hands it, and pages newest first.
 *
 * @layer Test
 */

import type {
  IWorkspaceAuditRepository,
  ListWorkspaceAuditParams,
  StoredWorkspaceAuditEvent,
  WorkspaceAuditFilter,
  WorkspaceAuditPage
} from '../../src/server/interfaces/workspace-audit-repository.interface'
import type { WorkspaceAuditEvent } from '../../src/server/interfaces/workspace-audit.interface'

/** The repository, and the events it holds for a test to read or seed. */
export interface MemoryAuditRepository extends IWorkspaceAuditRepository {
  /** Every event stored so far, in the order it was added. */
  readonly events: StoredWorkspaceAuditEvent[]
  /** Parameters of every `list` call, to show what the library asked for. */
  readonly calls: ListWorkspaceAuditParams[]
}

/** The subject of an event, as the port defines it. */
function subjectOf(event: StoredWorkspaceAuditEvent): string | undefined {
  if (event.type === 'ownership.transferred') return event.toUserId
  return 'userId' in event ? event.userId : undefined
}

/** Whether an event passes the window and the filters. */
function matches(event: StoredWorkspaceAuditEvent, filter: WorkspaceAuditFilter): boolean {
  const at = Date.parse(event.at)
  return (
    at >= Date.parse(filter.from) &&
    at < Date.parse(filter.to) &&
    (filter.types === undefined || filter.types.some((type) => type === event.type)) &&
    (filter.actorUserId === undefined || event.actorUserId === filter.actorUserId) &&
    (filter.subjectUserId === undefined || subjectOf(event) === filter.subjectUserId)
  )
}

/** Newest first; the id breaks a tie. */
function newestFirst(a: StoredWorkspaceAuditEvent, b: StoredWorkspaceAuditEvent): number {
  return Date.parse(b.at) - Date.parse(a.at) || b.id.localeCompare(a.id)
}

/**
 * Creates the repository.
 *
 * @returns An empty repository that implements only the per-workspace read.
 */
export function memoryAuditRepository(): MemoryAuditRepository {
  const events: StoredWorkspaceAuditEvent[] = []
  const calls: ListWorkspaceAuditParams[] = []
  return {
    events,
    calls,
    append: (event: WorkspaceAuditEvent): Promise<void> => {
      events.push({ ...event, id: `evt-${String(events.length + 1).padStart(4, '0')}` })
      return Promise.resolve()
    },
    list: (params): Promise<WorkspaceAuditPage<StoredWorkspaceAuditEvent>> => {
      calls.push(params)
      const rows = events
        .filter((event) => event.tenantId === params.tenantId)
        .filter((event) => event.workspaceId === params.workspaceId)
        .filter((event) => matches(event, params))
        .sort(newestFirst)
        .filter(
          (event) =>
            params.after === undefined ||
            Date.parse(event.at) < Date.parse(params.after.at) ||
            (Date.parse(event.at) === Date.parse(params.after.at) && event.id < params.after.id)
        )
      const items = rows.slice(0, params.limit)
      return Promise.resolve({ items, nextCursor: rows.length > items.length ? 'more' : null })
    }
  }
}
