/**
 * @fileoverview Keyset paging shared by the in-memory stores: an opaque cursor that names the list it pages.
 *
 * @layer Testing
 */

import { createHash } from 'node:crypto'

import type { MembershipPage } from '../server/interfaces/membership-repository.interface'

/** The key a page is ordered by: an instant, then an id. */
export type PageKey = [number, string]

/** Orders two page keys, ascending. */
export function byKey(a: PageKey, b: PageKey): number {
  return a[0] - b[0] || Number(a[1] > b[1]) - Number(a[1] < b[1])
}

/**
 * Reads a cursor, which holds the digest of the list it was issued for (see {@link scopeOf}) and the key
 * of the last row it returned, so its length does not grow with the list's filters.
 *
 * @returns The key to continue after, or `null` for a cursor that is malformed or was issued for
 *   another list, which restarts the list instead of widening it.
 */
function readCursor(cursor: string | undefined, scope: string): PageKey | null {
  if (cursor === undefined) return null
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (!Array.isArray(parsed) || parsed.length !== 3) return null
    const [issuedFor, at, id] = parsed as unknown[]
    return issuedFor === scope && typeof at === 'number' && typeof id === 'string' ? [at, id] : null
  } catch {
    return null
  }
}

/**
 * The scope of a cursor: a digest of the list it pages and the ids and filters that narrow it, so no list
 * takes another's and the cursor's length does not grow with them.
 */
export const scopeOf = (
  list:
    | 'listForUser'
    | 'listForWorkspace'
    | 'listSoleOwned'
    | 'listWorkspaces'
    | 'listWorkspacesAcrossTenants',
  ...ids: string[]
): string =>
  createHash('sha256')
    .update(JSON.stringify([list, ...ids]))
    .digest('base64url')

/** One keyset page of rows, ordered ascending by `keyOf`, for the list named by `scope`. */
export function pageOf<T>(
  rows: T[],
  keyOf: (row: T) => PageKey,
  scope: string,
  cursor: string | undefined,
  limit: number
): MembershipPage<T> {
  const after = readCursor(cursor, scope)
  const ordered = [...rows].sort((a, b) => byKey(keyOf(a), keyOf(b)))
  const rest = after === null ? ordered : ordered.filter((row) => byKey(keyOf(row), after) > 0)
  const items = rest.slice(0, limit)
  const last = items[items.length - 1]
  const [at, id] = last === undefined ? [0, ''] : keyOf(last)
  const nextCursor =
    rest.length > items.length
      ? Buffer.from(JSON.stringify([scope, at, id])).toString('base64url')
      : null
  return { items, nextCursor }
}
