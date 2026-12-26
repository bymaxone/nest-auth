/**
 * @fileoverview An in-memory `IAuthEventRepository` for tests and for hosts that want a reference to
 * compare their own against. Not for production: it holds every event in the process and loses them
 * at exit.
 *
 * It imports nothing at run time, so the testing entry has no dependency on the main entry. Rows are
 * copied in and out, so a caller that changes a record after `append` or a row after `list` changes
 * nothing stored.
 *
 * @layer Testing
 */

import type {
  AuthEventIpCount,
  AuthEventReasonCount,
  AuthEventRecord,
  AuthEventsFilter,
  AuthEventsScope,
  CountAuthEventsParams,
  IAuthEventRepository,
  ListAuthEventsParams
} from '../server/interfaces/auth-event-repository.interface'
import type { AuthEventPortAdapter } from './auth-event-conformance.types'

/** The in-memory store: the port, the adapter the conformance kit takes, and a reset. */
export interface InMemoryAuthEventStore {
  /** The port. */
  repository: IAuthEventRepository
  /** The port with its reset, as `runAuthEventPortConformance` takes it. */
  adapter: AuthEventPortAdapter
  /** Deletes every event. */
  reset: () => Promise<void>
  /** How many events the store holds. */
  size: () => number
}

/** Where a page ended: the instant of its last row and that row's id. */
type Place = [at: number, id: string]

/** Whether a row is inside the tenant scope the read names. */
function inScope(row: AuthEventRecord, scope: AuthEventsScope): boolean {
  if (scope.tenantId !== undefined && row.tenantId !== scope.tenantId) return false
  return scope.tenantIds === undefined || scope.tenantIds.includes(row.tenantId)
}

/** Whether a row is inside the window `[from, to)`. */
function inWindow(row: AuthEventRecord, from: string, to: string): boolean {
  const at = Date.parse(row.at)
  return at >= Date.parse(from) && at < Date.parse(to)
}

/** Whether a row satisfies every field filter the read names; absent ones exclude nothing. */
function matchesFilter(row: AuthEventRecord, filter: AuthEventsFilter): boolean {
  if (filter.types !== undefined && !filter.types.includes(row.type)) return false
  if (filter.reasons !== undefined && (row.reason === null || !filter.reasons.includes(row.reason)))
    return false
  return (
    (filter.userId === undefined || row.userId === filter.userId) &&
    (filter.email === undefined || row.email === filter.email) &&
    (filter.ip === undefined || row.ip === filter.ip) &&
    (filter.sessionFamily === undefined || row.sessionFamily === filter.sessionFamily) &&
    (filter.plane === undefined || row.plane === filter.plane)
  )
}

/** Orders two places, newest first: later instant first, then the larger id. */
function newestFirst(a: Place, b: Place): number {
  if (a[0] !== b[0]) return b[0] - a[0]
  return Number(a[1] < b[1]) - Number(a[1] > b[1])
}

/** The place of a row. */
const placeOf = (row: AuthEventRecord): Place => [Date.parse(row.at), row.id]

/** The cursor that continues after `row`: its place, encoded. */
const cursorAfter = (row: AuthEventRecord): string =>
  Buffer.from(JSON.stringify(placeOf(row))).toString('base64url')

/** Reads a cursor, or `null` for one that is malformed, which restarts the list. */
function readCursor(cursor: string | undefined): Place | null {
  if (cursor === undefined) return null
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (!Array.isArray(parsed) || parsed.length !== 2) return null
    const [at, id] = parsed as unknown[]
    return typeof at === 'number' && typeof id === 'string' ? [at, id] : null
  } catch {
    return null
  }
}

/** The rows a count reads: inside the window, the scope and the types. */
function countable(
  rows: readonly AuthEventRecord[],
  params: CountAuthEventsParams
): AuthEventRecord[] {
  return rows.filter(
    (row) =>
      inWindow(row, params.from, params.to) &&
      inScope(row, params) &&
      (params.types === undefined || params.types.includes(row.type))
  )
}

/** Counts the rows by type and reason. */
function reasonCounts(rows: readonly AuthEventRecord[]): AuthEventReasonCount[] {
  const groups = new Map<string, AuthEventReasonCount>()
  for (const row of rows) {
    const key = JSON.stringify([row.type, row.reason])
    const group = groups.get(key) ?? { type: row.type, reason: row.reason, count: 0 }
    group.count += 1
    groups.set(key, group)
  }
  return [...groups.values()]
}

/** Counts the rows by address, the busiest first. */
function ipCounts(rows: readonly AuthEventRecord[], topN: number | undefined): AuthEventIpCount[] {
  const groups = new Map<string, { count: number; users: Set<string> }>()
  for (const row of rows) {
    const group = groups.get(row.ip) ?? { count: 0, users: new Set<string>() }
    group.count += 1
    if (row.userId !== null) group.users.add(row.userId)
    groups.set(row.ip, group)
  }
  const counted = [...groups].map(([ip, g]) => ({
    ip,
    count: g.count,
    distinctUsers: g.users.size
  }))
  counted.sort((a, b) => b.count - a.count || Number(a.ip > b.ip) - Number(a.ip < b.ip))
  return topN === undefined ? counted : counted.slice(0, topN)
}

/**
 * Creates an empty in-memory event store.
 *
 * @returns The port, the conformance adapter over it, a reset and a size.
 * @example
 * const { adapter } = createInMemoryAuthEventStore()
 * const report = await runAuthEventPortConformance(adapter)
 */
export function createInMemoryAuthEventStore(): InMemoryAuthEventStore {
  let rows: AuthEventRecord[] = []
  const repository: IAuthEventRepository = {
    append: async (event) => {
      rows.push({ ...event })
    },
    list: async (params: ListAuthEventsParams) => {
      const matched = rows
        .filter(
          (row) =>
            inWindow(row, params.from, params.to) &&
            inScope(row, params) &&
            matchesFilter(row, params)
        )
        .sort((a, b) => newestFirst(placeOf(a), placeOf(b)))
      const after = readCursor(params.cursor)
      const rest =
        after === null ? matched : matched.filter((row) => newestFirst(placeOf(row), after) > 0)
      const items = rest.slice(0, params.limit)
      const last = items.at(-1)
      return {
        items: items.map((row) => ({ ...row })),
        nextCursor: last !== undefined && rest.length > items.length ? cursorAfter(last) : null
      }
    },
    countByReason: async (params) => {
      return reasonCounts(countable(rows, params))
    },
    countByIp: async (params) => {
      return ipCounts(countable(rows, params), params.topN)
    },
    purge: async ({ tenantId, before, limit }) => {
      const doomed = rows
        .filter(
          (row) =>
            (tenantId === undefined || row.tenantId === tenantId) &&
            Date.parse(row.at) < before.getTime()
        )
        .sort((a, b) => newestFirst(placeOf(b), placeOf(a)))
        .slice(0, limit)
      const gone = new Set(doomed.map((row) => row.id))
      rows = rows.filter((row) => !gone.has(row.id))
      return gone.size
    }
  }
  const reset = async (): Promise<void> => {
    rows = []
  }
  return { repository, adapter: { repository, reset }, reset, size: () => rows.length }
}
