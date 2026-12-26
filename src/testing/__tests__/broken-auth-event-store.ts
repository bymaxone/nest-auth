/**
 * @fileoverview An authentication event store that is sound except in the one way a defect names:
 * a field dropped or rewritten on the way in, a record kept by reference, a type refused, appends that
 * race and lose one another, or a scope the read widens, narrows or ignores. Each defect is a real way a
 * store breaks a rule of the port, written down so the kit's cases can be shown to reject it. Spec-only.
 *
 * @layer Testing
 */

import { countedWrongly, type CountFault } from './broken-auth-event-count'
import type {
  AuthEventRecord,
  IAuthEventRepository,
  ListAuthEventsParams
} from '../../server/interfaces/auth-event-repository.interface'
import type { AuthEventPortAdapter } from '../auth-event-conformance.types'
import { createInMemoryAuthEventStore } from '../in-memory-auth-event-store'
import { pagedWrongly, type PagingFault } from './broken-auth-event-paging'
import { purgedWrongly, type PurgeFault } from './broken-auth-event-purge'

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
  | 'oldestFirst'
  | 'ignoresLimit'
  | 'cursorWhenFull'
  | 'cursorEmbedsQuery'
  | 'emptyPageCursor'
  | 'rawRows'
  | 'returnsOwnObjects'
  | 'refusesSignal'
  | 'purgeLeavesCounters'
  | PagingFault
  | PurgeFault
  | CountFault

/** The paging faults, which replace the page the reference store cuts. */
const PAGING: readonly PagingFault[] = [
  'offsetCursor',
  'skipsRowPerPage',
  'cursorOnInstantOnly',
  'cursorNamesRowId',
  'unorderedTies'
]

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

/** What a broken store remembers between calls. */
interface Memory {
  aliases: Map<string, AuthEventRecord>
  owned: Map<string, AuthEventRecord>
}

/** The page type of the port. */
type Page = Awaited<ReturnType<IAuthEventRepository['list']>>

/**
 * A cursor that carries the whole query along with the place. The query leaves out the cursor the
 * read came with: carrying it would double the cursor at every page, so a store whose cursor never
 * advances would exhaust memory in a few dozen pages instead of failing at the page limit.
 */
function embed(cursor: string, params: ListAuthEventsParams): string {
  const query: Partial<ListAuthEventsParams> = { ...params }
  delete query.cursor
  return Buffer.from(JSON.stringify({ query, cursor })).toString('base64url')
}

/** The place inside a cursor `embed` wrote. */
function unembed(cursor: string): string {
  const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
  return typeof parsed === 'object' &&
    parsed !== null &&
    'cursor' in parsed &&
    typeof parsed.cursor === 'string'
    ? parsed.cursor
    : cursor
}

/** The row a store returns: its alias for the caller's object, or its own copy of the row it keeps. */
function returned(
  row: AuthEventRecord,
  has: (d: Defect) => boolean,
  memory: Memory
): AuthEventRecord {
  const alias = memory.aliases.get(row.id)
  if (alias !== undefined) return alias
  if (!has('returnsOwnObjects')) return row
  const kept = memory.owned.get(row.id) ?? row
  memory.owned.set(row.id, kept)
  return kept
}

/** The page as a broken store hands it back: the rows, their order and the cursor. */
function shaped(
  page: Page,
  params: ListAuthEventsParams,
  has: (d: Defect) => boolean,
  memory: Memory
): Page {
  let items = page.items.map((row) => returned(row, has, memory))
  if (has('oldestFirst')) items = [...items].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  if (has('rawRows')) items = items.map((row) => ({ ...row, _id: row.id }))
  let nextCursor = page.nextCursor
  const last = items[items.length - 1]
  if (
    has('cursorWhenFull') &&
    nextCursor === null &&
    last !== undefined &&
    items.length === params.limit
  ) {
    nextCursor = Buffer.from(JSON.stringify([Date.parse(last.at), last.id])).toString('base64url')
  }
  if (has('cursorEmbedsQuery') && nextCursor !== null) nextCursor = embed(nextCursor, params)
  if (has('emptyPageCursor') && items.length === 0) nextCursor = ''
  return { items, nextCursor }
}

/** The read as a broken store sends it to the reference store. */
function sent(params: ListAuthEventsParams, has: (d: Defect) => boolean): ListAuthEventsParams {
  const next = { ...params }
  if (has('ignoresLimit')) next.limit = 1000
  if (has('cursorEmbedsQuery') && next.cursor !== undefined) next.cursor = unembed(next.cursor)
  return next
}

/**
 * A store over the reference store with the given defects.
 *
 * @param defects - The ways to break it; none gives a sound store.
 * @returns The broken port with a `reset` that empties the store under it.
 */
export function brokenAuthEventAdapter(defects: readonly Defect[]): AuthEventPortAdapter {
  const has = (d: Defect): boolean => defects.includes(d)
  const store = createInMemoryAuthEventStore()
  const inner = store.repository
  const memory: Memory = { aliases: new Map(), owned: new Map() }
  const fault = PAGING.find(has)
  const counterStore = createInMemoryAuthEventStore()
  const counters = counterStore.repository
  let flight = 0
  const repository: IAuthEventRepository = {
    ...inner,
    ...countedWrongly(inner, has),
    ...(has('purgeLeavesCounters')
      ? { countByReason: counters.countByReason, countByIp: counters.countByIp }
      : {}),
    purge: async (params) => await purgedWrongly(inner, params, has),
    append: async (event) => {
      const row = written(event, has)
      if (has('keepsCallersObject')) memory.aliases.set(event.id, event)
      if (has('purgeLeavesCounters')) await counters.append(row)
      if (!has('losesRacingAppends')) return await inner.append(row)
      const clash = flight > 0
      flight += 1
      await gap()
      flight -= 1
      if (!clash) await inner.append(row)
    },
    list: async (params, options) => {
      if (has('refusesSignal') && options !== undefined) throw new Error('not a filter')
      const wide = has('filterAfterLimit') ? withoutFilters(params) : params
      const { params: next, after } = filtered(scoped(sent(wide, has), has), has)
      if (has('filterAfterLimit')) after.push(...afterTests(params))
      const page =
        fault === undefined
          ? await inner.list(next, options)
          : await pagedWrongly(inner, fault, next, options)
      return shaped(
        { ...page, items: page.items.filter((row) => after.every((t) => t(row))) },
        params,
        has,
        memory
      )
    }
  }
  const reset = async (): Promise<void> => {
    await store.reset()
    await counterStore.reset()
  }
  return { repository, reset }
}
