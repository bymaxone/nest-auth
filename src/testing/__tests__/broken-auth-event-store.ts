/**
 * @fileoverview An authentication event store that is sound except in the one way a defect names:
 * a field dropped or rewritten on the way in, a record kept by reference, a type refused, appends that
 * race and lose one another, or a scope the read widens, narrows or ignores. Each defect is a real way a
 * store breaks a rule of the port, written down so the kit's cases can be shown to reject it. Spec-only.
 *
 * @layer Testing
 */

import type {
  AuthEventRecord,
  IAuthEventRepository,
  ListAuthEventsParams
} from '../../server/interfaces/auth-event-repository.interface'
import { createInMemoryAuthEventStore } from '../in-memory-auth-event-store'

/** The ways the store can be broken. */
export type Defect =
  | 'dropsVia'
  | 'nullAsEmpty'
  | 'platformTenantMangled'
  | 'truncatesUserAgent'
  | 'lowercasesIp'
  | 'keepsCallersObject'
  | 'rejectsLaterTypes'
  | 'losesRacingAppends'
  | 'ignoresTenantId'
  | 'emptyTenantIsAbsent'
  | 'tenantIncludesPlatform'
  | 'firstTenantIdOnly'
  | 'capsTenantIds'
  | 'unscopedIsPlatformOnly'
  | 'ignoresPlane'
  | 'planeShadowsTenant'

/** Lets every append already started reach its next step: the gap a non-atomic store leaves open. */
const gap = async (): Promise<void> => {
  for (let turn = 0; turn < 4; turn += 1) await Promise.resolve()
}

/** The record as a broken store writes it. */
function written(event: AuthEventRecord, has: (d: Defect) => boolean): AuthEventRecord {
  let row = { ...event }
  if (has('dropsVia')) row = { ...row, via: null, sessionFamily: null }
  if (has('nullAsEmpty')) {
    row = { ...row, userId: row.userId ?? '', email: row.email ?? '', reason: row.reason ?? '' }
  }
  if (has('platformTenantMangled') && row.tenantId === '') row = { ...row, tenantId: '(platform)' }
  if (has('truncatesUserAgent')) row = { ...row, userAgent: row.userAgent.slice(0, 255) }
  if (has('lowercasesIp')) row = { ...row, ip: row.ip.toLowerCase() }
  if (has('rejectsLaterTypes') && ['oauth_login', 'account_deleted', 'unlock'].includes(row.type)) {
    throw new Error(`type "${row.type}" is not in the column's enum`)
  }
  return row
}

/** The read as a broken store scopes it. */
function scoped(params: ListAuthEventsParams, has: (d: Defect) => boolean): ListAuthEventsParams {
  const p = { ...params }
  if (has('ignoresTenantId')) delete p.tenantId
  if (has('emptyTenantIsAbsent') && p.tenantId === '') delete p.tenantId
  if (has('tenantIncludesPlatform') && p.tenantId !== undefined && p.tenantId !== '') {
    p.tenantIds = [p.tenantId, '']
    delete p.tenantId
  }
  if (has('firstTenantIdOnly') && p.tenantIds !== undefined) p.tenantIds = p.tenantIds.slice(0, 1)
  if (has('capsTenantIds') && p.tenantIds !== undefined) p.tenantIds = p.tenantIds.slice(0, 32)
  if (has('unscopedIsPlatformOnly') && p.tenantId === undefined && p.tenantIds === undefined) {
    p.tenantId = ''
  }
  if (has('ignoresPlane')) delete p.plane
  if (has('planeShadowsTenant') && p.plane !== undefined) delete p.tenantId
  return p
}

/**
 * A store over the reference store with the given defects.
 *
 * @param defects - The ways to break it; none gives a sound store.
 * @returns The broken port.
 */
export function brokenAuthEventStore(defects: readonly Defect[]): IAuthEventRepository {
  const has = (d: Defect): boolean => defects.includes(d)
  const inner = createInMemoryAuthEventStore().repository
  const aliases = new Map<string, AuthEventRecord>()
  let flight = 0
  return {
    ...inner,
    append: async (event) => {
      const row = written(event, has)
      if (has('keepsCallersObject')) aliases.set(event.id, event)
      if (!has('losesRacingAppends')) return await inner.append(row)
      const clash = flight > 0
      flight += 1
      await gap()
      flight -= 1
      if (!clash) await inner.append(row)
    },
    list: async (params, options) => {
      const page = await inner.list(scoped(params, has), options)
      return { ...page, items: page.items.map((item) => aliases.get(item.id) ?? item) }
    }
  }
}
