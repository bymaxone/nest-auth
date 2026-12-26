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
  | 'typesFirstOnly'
  | 'reasonOrType'
  | 'typesOrReasons'
  | 'userIdPrefix'
  | 'emailInsensitive'
  | 'emailLike'
  | 'emailRegex'
  | 'ipPrefix'
  | 'ipNormalised'
  | 'sessionFamilyPrefix'
  | 'firstFilterOnly'
  | 'absentUserIsNotNull'
  | 'filterAfterLimit'
  | 'fromExclusive'
  | 'toInclusive'
  | 'secondPrecision'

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
  if (has('secondPrecision')) row = { ...row, at: `${row.at.slice(0, 19)}.000Z` }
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

/** A row test a broken filter applies after the inner read. */
type RowTest = (row: AuthEventRecord) => boolean

/** The filter fields a read can carry. */
const FILTERS = ['types', 'reasons', 'userId', 'email', 'ip', 'sessionFamily', 'plane'] as const

/** `LIKE`: `%` is any run and `_` any one character, the rest literal. */
const like = (pattern: string): RegExp =>
  new RegExp(
    `^${pattern
      .split(/([%_])/)
      .map((part) =>
        part === '%' ? '.*' : part === '_' ? '.' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      )
      .join('')}$`,
    's'
  )

/** The read as a broken store filters it: the params it passes on and the tests it applies after. */
function filtered(
  params: ListAuthEventsParams,
  has: (d: Defect) => boolean
): { params: ListAuthEventsParams; after: RowTest[] } {
  const p = { ...params }
  const after: RowTest[] = []
  if (has('typesFirstOnly') && p.types !== undefined) p.types = p.types.slice(0, 1)
  if (has('reasonOrType') && p.reasons !== undefined) {
    const reasons = p.reasons
    delete p.reasons
    after.push((row) => reasons.includes(row.reason ?? row.type))
  }
  if (has('typesOrReasons') && p.types !== undefined && p.reasons !== undefined) {
    const { types, reasons } = p
    delete p.reasons
    delete p.types
    after.push(
      (row) => types.includes(row.type) || (row.reason !== null && reasons.includes(row.reason))
    )
  }
  const text = (
    key: 'userId' | 'email' | 'ip' | 'sessionFamily',
    defect: Defect,
    test: (got: string, want: string) => boolean
  ): void => {
    const want = p[key]
    if (!has(defect) || want === undefined) return
    delete p[key]
    after.push((row) => row[key] !== null && test(row[key], want))
  }
  text('userId', 'userIdPrefix', (got, want) => got.startsWith(want.slice(0, 35)))
  text('email', 'emailInsensitive', (got, want) => got.toLowerCase() === want.toLowerCase())
  text('email', 'emailLike', (got, want) => like(want).test(got))
  text('email', 'emailRegex', (got, want) => new RegExp(want).test(got))
  text('ip', 'ipPrefix', (got, want) => got.startsWith(want))
  text('ip', 'ipNormalised', (got, want) => got.toLowerCase() === want.toLowerCase())
  text('sessionFamily', 'sessionFamilyPrefix', (got, want) => got.startsWith(want.slice(0, 35)))
  if (has('firstFilterOnly')) {
    const first = FILTERS.find((key) => p[key] !== undefined)
    for (const key of FILTERS) if (key !== first) delete p[key]
  }
  if (has('absentUserIsNotNull') && p.userId === undefined) after.push((row) => row.userId !== null)
  if (has('fromExclusive')) p.from = new Date(Date.parse(p.from) + 1).toISOString()
  if (has('toInclusive')) p.to = new Date(Date.parse(p.to) + 1).toISOString()
  return { params: p, after }
}

/** The params with the type and reason filters removed. */
function withoutFilters(params: ListAuthEventsParams): ListAuthEventsParams {
  const p = { ...params }
  delete p.types
  delete p.reasons
  return p
}

/** The row tests that stand for the filter fields of `params`. */
function afterTests(params: ListAuthEventsParams): RowTest[] {
  return [
    (row) => params.types === undefined || params.types.includes(row.type),
    (row) =>
      params.reasons === undefined || (row.reason !== null && params.reasons.includes(row.reason))
  ]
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
      const wide = has('filterAfterLimit') ? withoutFilters(params) : params
      const { params: next, after } = filtered(scoped(wide, has), has)
      if (has('filterAfterLimit')) after.push(...afterTests(params))
      const page = await inner.list(next, options)
      return {
        ...page,
        items: page.items
          .filter((row) => after.every((test) => test(row)))
          .map((item) => aliases.get(item.id) ?? item)
      }
    }
  }
}
