/**
 * @fileoverview Perturbs one answer of a correct authentication event store, so a spec can pin the
 * exact failure message of a kit assertion. A perturbation is the position of the repository call to
 * alter and a kind string, both plain data, so a table of them replays without a generator. Spec-only.
 *
 * @layer Testing
 */

import type { AuthEventRecord } from '../../server/interfaces/auth-event-repository.interface'
import type { AuthEventPortAdapter } from '../auth-event-conformance.types'
import { applyKind } from './message-probes'

/** One answer of the port, as the correct store gave it. */
export interface RecordedCall {
  readonly method: string
  readonly result: unknown
}

/** The call to alter and how. */
export interface Perturbation {
  readonly call: number
  readonly kind: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A row that is not among `rows`, taken from what the run appended. */
const strangerTo = (
  rows: readonly AuthEventRecord[],
  appended: readonly AuthEventRecord[]
): AuthEventRecord[] => {
  const known = new Set(rows.map((row) => row.id))
  return appended.filter((row) => !known.has(row.id)).slice(0, 1)
}

/** The rows of an answer: a page's items or the array itself. */
const rowsOf = (result: unknown): unknown[] | undefined => {
  if (Array.isArray(result)) return result
  if (isRecord(result) && Array.isArray(result.items)) return result.items
  return undefined
}

/** An answer with its rows replaced. */
const withRows = (result: unknown, rows: unknown[]): unknown =>
  Array.isArray(result) ? rows : { ...(result as Record<string, unknown>), items: rows }

/** One row altered at a field. */
const alterRow = (row: unknown, field: string, how: string): unknown => {
  if (!isRecord(row)) return row
  if (how === 'null') return { ...row, [field]: null }
  if (how === 'num')
    return { ...row, [field]: typeof row[field] === 'number' ? Number(row[field]) + 1 : 1 }
  return { ...row, [field]: 'perturbed' }
}

/** An answer altered the way a kind says. */
function alter(result: unknown, kind: string, appended: readonly AuthEventRecord[]): unknown {
  const rows = rowsOf(result)
  if (rows === undefined || kind.startsWith('field:') || kind === 'null' || kind === 'text') {
    return applyKind(result, kind)
  }
  if (kind === 'drop-first') return withRows(result, rows.slice(1))
  if (kind === 'drop-last') return withRows(result, rows.slice(0, -1))
  if (kind === 'extra') {
    return withRows(result, [...rows, ...strangerTo(rows as AuthEventRecord[], appended)])
  }
  if (kind === 'only-extra') {
    return withRows(result, strangerTo(rows as AuthEventRecord[], appended))
  }
  if (kind === 'empty-rows') return withRows(result, [])
  if (kind === 'rev-rows') return withRows(result, [...rows].reverse())
  if (kind === 'dup-rows') return withRows(result, [...rows, ...rows.slice(0, 1)])
  const [position, field = '', how = 'text'] = kind.split(':')
  const index = position === 'last' ? rows.length - 1 : 0
  return withRows(
    result,
    rows.map((row, at) => (at === index ? alterRow(row, field, how) : row))
  )
}

/** What a wrapped repository does with the answer of each call. */
type Decide = (index: number, method: string, result: unknown) => unknown

/** An adapter whose repository answers through `decide`, numbered in call order. */
function wrap(
  adapter: AuthEventPortAdapter,
  decide: Decide,
  appended: AuthEventRecord[]
): AuthEventPortAdapter {
  let calls = 0
  const repository = new Proxy(adapter.repository, {
    get(target, name) {
      const member: unknown = Reflect.get(target, name)
      if (typeof member !== 'function') return member
      return async (...args: unknown[]): Promise<unknown> => {
        const index = calls++
        if (name === 'append') appended.push(args[0] as AuthEventRecord)
        return decide(index, String(name), await Reflect.apply(member, target, args))
      }
    }
  })
  return { ...adapter, repository }
}

/** An adapter that records every answer its repository gives, in call order. */
export function recording(
  adapter: AuthEventPortAdapter,
  into: RecordedCall[]
): AuthEventPortAdapter {
  return wrap(
    adapter,
    (index, method, result) => {
      into[index] = { method, result }
      return result
    },
    []
  )
}

/** An adapter that alters the one answer a perturbation names. */
export function perturbed(adapter: AuthEventPortAdapter, p: Perturbation): AuthEventPortAdapter {
  const appended: AuthEventRecord[] = []
  return wrap(
    adapter,
    (index, _method, result) => (index === p.call ? alter(result, p.kind, appended) : result),
    appended
  )
}

/** The kinds that make sense for one answer. */
export function kindsFor(result: unknown): string[] {
  if (result === undefined) return []
  if (typeof result === 'number') return ['null', 'num']
  const rows = rowsOf(result)
  if (rows === undefined) return ['null', 'text']
  const kinds = [
    'null',
    'empty-rows',
    'rev-rows',
    'dup-rows',
    'drop-first',
    'drop-last',
    'extra',
    'only-extra'
  ]
  if (isRecord(result))
    kinds.push('field:nextCursor:null', 'field:nextCursor:text', 'field:items:null')
  const first = rows[0]
  if (isRecord(first)) {
    for (const [field, value] of Object.entries(first)) {
      const how = typeof value === 'number' ? ['text', 'null', 'num'] : ['text', 'null']
      for (const position of ['first', 'last']) {
        for (const h of how) kinds.push(`${position}:${field}:${h}`)
      }
    }
  }
  return kinds
}
