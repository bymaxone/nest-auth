/**
 * @fileoverview The ways a store pages wrongly, over the reference store's rows: a cursor that is an
 * offset, that skips a row per page, that names an instant alone or a row id, and ties whose order
 * follows the page size. Each reads the whole stream and cuts the page itself. Spec-only.
 *
 * @layer Testing
 */

import type {
  AuthEventReadOptions,
  AuthEventRecord,
  IAuthEventRepository,
  ListAuthEventsParams
} from '../../server/interfaces/auth-event-repository.interface'

/** The wrong ways to page. */
export type PagingFault =
  'offsetCursor' | 'skipsRowPerPage' | 'cursorOnInstantOnly' | 'cursorNamesRowId' | 'unorderedTies'

/** The most pages `everyRow` follows: a store whose cursor never advances would otherwise grow the result until the process runs out of memory. */
const MAX_PAGES = 1000

/** Every row the reference store holds for `params`, newest first; throws when the store keeps naming a next page. */
async function everyRow(
  inner: IAuthEventRepository,
  params: ListAuthEventsParams,
  options: AuthEventReadOptions | undefined
): Promise<AuthEventRecord[]> {
  const base = { ...params, limit: 100 }
  delete base.cursor
  const all: AuthEventRecord[] = []
  let cursor: string | undefined
  for (let pages = 0; ; pages += 1) {
    if (pages === MAX_PAGES)
      throw new Error(`the reference store named a next page ${MAX_PAGES} times`)
    const page = await inner.list(cursor === undefined ? base : { ...base, cursor }, options)
    all.push(...page.items)
    cursor = page.nextCursor ?? undefined
    if (cursor === undefined) return all
  }
}

/** The rows with the ties of an instant ordered by id, ascending for an odd page size. */
function tiesByPageSize(rows: AuthEventRecord[], limit: number): AuthEventRecord[] {
  const sign = limit % 2 === 1 ? 1 : -1
  return [...rows].sort(
    (a, b) => Date.parse(b.at) - Date.parse(a.at) || sign * (a.id < b.id ? -1 : 1)
  )
}

/** The index the page after `cursor` starts at, in the way `fault` reads a cursor. */
function startAt(fault: PagingFault, rows: AuthEventRecord[], cursor: string | undefined): number {
  if (cursor === undefined) return 0
  const value = Buffer.from(cursor, 'base64url').toString('utf8')
  if (fault === 'offsetCursor' || fault === 'skipsRowPerPage') return Number(value)
  if (fault === 'cursorOnInstantOnly') {
    const at = rows.findIndex((row) => Date.parse(row.at) < Number(value))
    return at === -1 ? rows.length : at
  }
  return rows.findIndex((row) => row.id === value) + 1
}

/** What the next cursor holds after the page ending at `end`, in the way `fault` writes one. */
function cursorValue(fault: PagingFault, rows: AuthEventRecord[], end: number): string {
  const last = rows[end - 1]
  if (fault === 'cursorOnInstantOnly') return String(Date.parse(last?.at ?? ''))
  if (fault === 'cursorNamesRowId' || fault === 'unorderedTies') return last?.id ?? ''
  return String(fault === 'skipsRowPerPage' ? end + 1 : end)
}

/**
 * Reads a page the wrong way `fault` names.
 *
 * @param inner - The reference store.
 * @param fault - How to page.
 * @param params - The read.
 * @param options - The read options.
 * @returns The page.
 */
export async function pagedWrongly(
  inner: IAuthEventRepository,
  fault: PagingFault,
  params: ListAuthEventsParams,
  options: AuthEventReadOptions | undefined
): Promise<Awaited<ReturnType<IAuthEventRepository['list']>>> {
  const every = await everyRow(inner, params, options)
  const rows = fault === 'unorderedTies' ? tiesByPageSize(every, params.limit) : every
  const start = startAt(fault, rows, params.cursor)
  const end = start + params.limit
  const more = (fault === 'skipsRowPerPage' ? end + 1 : end) < rows.length
  const nextCursor = more ? Buffer.from(cursorValue(fault, rows, end)).toString('base64url') : null
  return { items: rows.slice(start, end), nextCursor }
}
