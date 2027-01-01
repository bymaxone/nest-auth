/**
 * @fileoverview The audited counts of the authentication event log: by reason and by address, for one tenant or across
 * tenants.
 *
 * Each count is its own audited read: the `requested` event is recorded before the store is asked, the store is asked
 * under `timeoutMs`, and the answer is checked and projected before it is returned.
 *
 * @layer Admin
 */

import type {
  AdminAuditActor,
  AdminAuditTarget,
  AuthEventsScope,
  CountAuthEventsParams,
  IAuthEventRepository
} from '@bymax-one/nest-auth'

import type { AdminAuditRunner } from './admin-audit-runner'
import type { CountQuery } from './auth-events-admin-count-input'
import { projectIpCounts, projectReasonCounts } from './auth-events-admin-count-rows'
import { readStore } from './auth-events-admin-store-read'
import type { AuthEventIpCounts, AuthEventReasonCounts } from './auth-events-admin.types'

/** The audit action of a read of the log. */
const READ_ACTION = 'auth.events.read'

/** What a count needs of the service that calls it. */
export interface CountDeps {
  store: IAuthEventRepository
  audit: AdminAuditRunner
  timeoutMs: number
  hmacKey: string
}

/** Where a count reads, as the store and the audit trail name it. */
export interface CountWhere {
  /** The scope the store is given. */
  scope: AuthEventsScope
  /** What the audit record names. */
  target: AdminAuditTarget
  /** The audit label of the scope. */
  kind: 'tenant' | 'tenants' | 'all'
  /** How many tenants the count names; never which. */
  tenantCount: number
}

/** The parameters of the store's count. */
function paramsOf(query: CountQuery, where: CountWhere, topN?: number): CountAuthEventsParams {
  return {
    from: query.from,
    to: query.to,
    ...(query.types === undefined ? {} : { types: query.types }),
    ...where.scope,
    ...(topN === undefined ? {} : { topN })
  }
}

/**
 * One audited count: the audit `requested` first, then `run`, then the audit `succeeded` or `failed`.
 * The audit record holds the scope, the window and the size, never a tenant id, a filter value or an address.
 */
async function audited<Result extends { items: unknown[] }>(
  deps: CountDeps,
  query: CountQuery,
  actor: AdminAuditActor,
  where: CountWhere,
  size: { topN?: number },
  run: () => Promise<Result>
): Promise<Result> {
  const record = await deps.audit.open({
    action: READ_ACTION,
    actor,
    target: where.target,
    details: {
      scope: where.kind,
      tenantCount: where.tenantCount,
      from: query.from,
      to: query.to,
      ...(size.topN === undefined ? {} : { topN: size.topN })
    }
  })
  try {
    const result = await run()
    await record.close('succeeded', { returned: result.items.length })
    return result
  } catch (error) {
    await record.close('failed')
    throw error
  }
}

/**
 * Counts the events of a scope by type and reason.
 *
 * @param deps - The store, the audit runner and the options the count reads.
 * @param query - The validated count.
 * @param actor - The caller as the audit trail names them.
 * @param where - The scope.
 * @returns One row for each type and reason.
 * @throws {@link AuthException} `auth.audit_unavailable` or `auth.audit_failed` when the audit hook is missing or fails;
 *   `auth.service_unavailable` when the store fails, answers a malformed count or does not answer within `timeoutMs`.
 */
export function countReasons(
  deps: CountDeps,
  query: CountQuery,
  actor: AdminAuditActor,
  where: CountWhere
): Promise<AuthEventReasonCounts> {
  return audited(deps, query, actor, where, {}, async () => ({
    items: projectReasonCounts(
      await readStore(deps.timeoutMs, (signal) =>
        deps.store.countByReason(paramsOf(query, where), { signal })
      )
    )
  }))
}

/**
 * Counts the events of a scope by address, the busiest first.
 *
 * The store is asked for one address more than `topN`, so an answer that holds it tells the list was cut. A count whose
 * types name none the host records answers an empty, complete list and does not ask the store.
 *
 * @param deps - The store, the audit runner and the options the count reads.
 * @param query - The validated count.
 * @param actor - The caller as the audit trail names them.
 * @param where - The scope.
 * @returns The addresses, as a network and a handle, never the address.
 * @throws {@link AuthException} As {@link countReasons}.
 */
export function countAddresses(
  deps: CountDeps,
  query: CountQuery,
  actor: AdminAuditActor,
  where: CountWhere
): Promise<AuthEventIpCounts> {
  const { topN } = query
  return audited(deps, query, actor, where, { topN }, async () => {
    if (query.types?.length === 0) return { items: [], isComplete: true }
    return projectIpCounts(
      await readStore(deps.timeoutMs, (signal) =>
        deps.store.countByIp(paramsOf(query, where, topN + 1), { signal })
      ),
      topN,
      deps.hmacKey
    )
  })
}
