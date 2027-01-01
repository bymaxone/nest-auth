/**
 * @fileoverview The counts of a broken event store: `countByReason` and `countByIp` that break one rule
 * of the port each, over the reference store.
 *
 * @layer Test
 */

import type {
  AuthEventIpCount,
  AuthEventReasonCount,
  AuthEventRecord,
  CountAuthEventsParams,
  IAuthEventRepository
} from '../../server/interfaces/auth-event-repository.interface'

/** The ways a count can be wrong. */
export type CountFault =
  | 'countMergesReasons'
  | 'countNullReasonIsEmpty'
  | 'countToInclusive'
  | 'countIgnoresTypes'
  | 'countIgnoresTenant'
  | 'countCapsAtPage'
  | 'countEmptyIsZeroRow'
  | 'countGroupsByTenant'
  | 'ipEmptyIsZeroRow'
  | 'ipToInclusive'
  | 'ipIgnoresTypes'
  | 'ipIgnoresTenant'
  | 'ipCapsAtPage'
  | 'ipFoldsCase'
  | 'ipBusiestLast'
  | 'ipIgnoresTopN'
  | 'ipTopNOneMore'
  | 'ipUsersAreEvents'
  | 'ipUsersOfBusiest'
  | 'ipUsersAreBareIds'
  | 'ipUsersIgnorePlane'

/** A page of the reference store; counts above it are the ones a capped store gets wrong. */
const PAGE = 100

/** The params a broken count passes on; `ip` picks the faults of the address count. */
function sentCount(
  p: CountAuthEventsParams,
  has: (f: CountFault) => boolean,
  ip: boolean
): CountAuthEventsParams {
  const next = { ...p }
  if (has(ip ? 'ipToInclusive' : 'countToInclusive') && next.to !== undefined) {
    next.to = new Date(Date.parse(next.to) + 1).toISOString()
  }
  if (has(ip ? 'ipIgnoresTypes' : 'countIgnoresTypes')) delete next.types
  if (has(ip ? 'ipIgnoresTenant' : 'countIgnoresTenant')) {
    delete next.tenantId
    delete next.tenantIds
  }
  return next
}

/** The reason rows as a broken count answers them. */
function reasonsAnswered(
  rows: AuthEventReasonCount[],
  has: (f: CountFault) => boolean
): AuthEventReasonCount[] {
  let out = rows
  if (has('countNullReasonIsEmpty')) out = out.map((r) => ({ ...r, reason: r.reason ?? '' }))
  if (has('countMergesReasons')) {
    const byType = new Map<string, AuthEventReasonCount>()
    for (const r of out) {
      const merged = byType.get(r.type) ?? { ...r, count: 0 }
      merged.count += r.count
      byType.set(r.type, merged)
    }
    out = [...byType.values()]
  }
  if (has('countCapsAtPage')) out = out.map((r) => ({ ...r, count: Math.min(r.count, PAGE) }))
  if (has('countEmptyIsZeroRow') && out.length === 0) {
    out = [{ type: 'login', reason: null, count: 0 }]
  }
  return out
}

/** The address rows with the addresses that differ in case added into one row. */
function foldedCase(rows: AuthEventIpCount[]): AuthEventIpCount[] {
  const byIp = new Map<string, AuthEventIpCount>()
  for (const r of rows) {
    const key = r.ip.toLowerCase()
    const folded = byIp.get(key) ?? { ip: key, count: 0, distinctUsers: 0 }
    folded.count += r.count
    folded.distinctUsers += r.distinctUsers
    byIp.set(key, folded)
  }
  return [...byIp.values()]
}

/** The key a broken count gives an account: the id alone, or the tenant and the id without the plane. */
function accountKey(row: AuthEventRecord, has: (f: CountFault) => boolean): string {
  return has('ipUsersAreBareIds') ? (row.userId ?? '') : JSON.stringify([row.tenantId, row.userId])
}

/** The address rows with their accounts counted by a key that leaves part of an account out. */
async function recounted(
  inner: IAuthEventRepository,
  rows: AuthEventIpCount[],
  params: CountAuthEventsParams,
  has: (f: CountFault) => boolean
): Promise<AuthEventIpCount[]> {
  const { topN: _topN, ...read } = params
  const accounts = new Map<string, Set<string>>()
  let cursor: string | null = null
  do {
    const page: Awaited<ReturnType<IAuthEventRepository['list']>> = await inner.list({
      ...read,
      limit: 100,
      ...(cursor === null ? {} : { cursor })
    })
    for (const row of page.items) {
      if (row.userId === null) continue
      const own = accounts.get(row.ip) ?? new Set<string>()
      accounts.set(row.ip, own.add(accountKey(row, has)))
    }
    cursor = page.nextCursor
  } while (cursor !== null)
  return rows.map((row) => ({ ...row, distinctUsers: accounts.get(row.ip)?.size ?? 0 }))
}

/** The address rows as a broken count answers them, from the events of the whole read. */
function ipsAnswered(
  rows: AuthEventIpCount[],
  has: (f: CountFault) => boolean,
  params: CountAuthEventsParams
): AuthEventIpCount[] {
  let out = rows
  if (has('ipUsersAreEvents')) out = out.map((r) => ({ ...r, distinctUsers: r.count }))
  if (has('ipUsersOfBusiest') && out.length > 0) {
    const most = Math.max(...out.map((r) => r.distinctUsers))
    out = out.map((r) => ({ ...r, distinctUsers: most }))
  }
  if (has('ipCapsAtPage')) out = out.map((r) => ({ ...r, count: Math.min(r.count, PAGE) }))
  if (has('ipFoldsCase')) out = foldedCase(out)
  if (has('ipEmptyIsZeroRow') && out.length === 0) {
    out = [{ ip: 'unknown', count: 0, distinctUsers: 0 }]
  }
  if (has('ipBusiestLast')) out = [...out].reverse()
  return has('ipTopNOneMore') || has('ipIgnoresTopN') || params.topN === undefined
    ? out
    : out.slice(0, params.topN)
}

/** `countByReason` and `countByIp` over `inner`, broken as `has` says. */
export function countedWrongly(
  inner: IAuthEventRepository,
  has: (f: CountFault) => boolean
): Pick<IAuthEventRepository, 'countByReason' | 'countByIp'> {
  return {
    countByReason: async (params, options) => {
      if (has('countGroupsByTenant') && params.tenantIds !== undefined) {
        const rows: AuthEventReasonCount[] = []
        for (const id of params.tenantIds) {
          const { tenantIds: _ids, ...rest } = sentCount(params, has, false)
          const own = { ...rest, tenantId: id }
          rows.push(...(await inner.countByReason(own, options)))
        }
        return reasonsAnswered(rows, has)
      }
      return reasonsAnswered(await inner.countByReason(sentCount(params, has, false), options), has)
    },
    countByIp: async (params, options) => {
      const sent = sentCount(params, has, true)
      if (has('ipTopNOneMore') && params.topN !== undefined) sent.topN = params.topN + 1
      if (has('ipIgnoresTopN')) delete sent.topN
      const rows = await inner.countByIp(sent, options)
      const counted =
        has('ipUsersAreBareIds') || has('ipUsersIgnorePlane')
          ? await recounted(inner, rows, sent, has)
          : rows
      return ipsAnswered(counted, has, params)
    }
  }
}
