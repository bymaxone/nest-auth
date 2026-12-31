/**
 * @fileoverview The ways a store purges wrongly, over the reference store: a boundary that is
 * inclusive, a count that is not the rows deleted, a limit or a tenant that is ignored, the empty
 * tenant or no tenant read as another scope. Each rewrites the call or its answer. Spec-only.
 *
 * @layer Testing
 */

import type { IAuthEventRepository } from '../../server/interfaces/auth-event-repository.interface'

/** The parameters of a purge. */
type PurgeParams = Parameters<IAuthEventRepository['purge']>[0]

/** The wrong ways to purge. */
export type PurgeFault =
  | 'purgeInclusive'
  | 'purgeReturnsLimit'
  | 'purgeIgnoresLimit'
  | 'purgeLimitIgnoresBefore'
  | 'purgeIgnoresTenant'
  | 'emptyTenantPurgesAll'
  | 'unscopedPurgesPlatformOnly'
  | 'purgeEmptyIsMinusOne'

/** The purge a broken store sends to the reference store. */
function sent(params: PurgeParams, has: (fault: PurgeFault) => boolean): PurgeParams {
  const next = { ...params }
  if (has('purgeInclusive')) next.before = new Date(next.before.getTime() + 1)
  if (has('purgeIgnoresLimit')) next.limit = 100_000
  if (has('purgeLimitIgnoresBefore')) next.before = new Date('2100-01-01T00:00:00.000Z')
  if (has('purgeIgnoresTenant')) delete next.tenantId
  if (has('emptyTenantPurgesAll') && next.tenantId === '') delete next.tenantId
  if (has('unscopedPurgesPlatformOnly') && next.tenantId === undefined) next.tenantId = ''
  return next
}

/**
 * Purges the wrong way the faults name.
 *
 * @param inner - The reference store.
 * @param params - The purge asked for.
 * @param has - Whether a fault is set.
 * @returns What the broken store reports.
 */
export async function purgedWrongly(
  inner: IAuthEventRepository,
  params: PurgeParams,
  has: (fault: PurgeFault) => boolean
): Promise<number> {
  const gone = await inner.purge(sent(params, has))
  if (has('purgeReturnsLimit') && gone > 0) return params.limit
  if (has('purgeEmptyIsMinusOne') && gone === 0) return -1
  return gone
}
