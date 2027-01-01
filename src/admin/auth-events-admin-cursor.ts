/**
 * @fileoverview The cursor a console receives: the store's own cursor, sealed to the query and the scope it was issued for.
 *
 * A store cursor is opaque and the library cannot read it, so a caller who holds one could hand it to another query, or to
 * another tenant's. The seal is an HMAC under the library's key over the scope, every filter and the store's cursor, so a
 * cursor of another query, or one whose store part was swapped, is not accepted.
 *
 * @layer Admin
 */

import { timingSafeEqual } from 'node:crypto'

import { hmacSha256 } from '@bymax-one/nest-auth'
import type { AuthEventsFilter } from '@bymax-one/nest-auth'

/** Which events a read covers: one tenant, a list of tenants, or every tenant and the platform plane. */
export type EventScope =
  | { readonly kind: 'tenant'; readonly tenantId: string }
  | { readonly kind: 'tenants'; readonly tenantIds: readonly string[] }
  | { readonly kind: 'all' }

/** The form version, so a later change of what is sealed makes an earlier cursor restart at the first page. */
const VERSION = 1

/** The domain of the seal, so it can never equal another HMAC the library computes under the same key. */
const DOMAIN = 'auth-event-cursor'

/** The longest store cursor the port allows: a non-empty string of at most this many characters. */
export const MAX_STORE_CURSOR = 1024

/** The bytes the sealed form adds around the store cursor: `{"v":1,"c":"`, `","m":"`, the 64-digit seal and `"}`. */
const SEALED_FRAME_BYTES = 12 + 7 + 64 + 2

/** The most bytes one character of a store cursor takes once JSON-escaped: `\u0001` is six. */
const MAX_ESCAPED_BYTES = 6

/**
 * The longest sealed cursor a caller can hold: the unpadded base64url length of the largest sealed form of a store
 * cursor of {@link MAX_STORE_CURSOR} characters, every one of them escaped to six bytes.
 */
export const MAX_SEALED_CURSOR = Math.ceil(
  ((MAX_STORE_CURSOR * MAX_ESCAPED_BYTES + SEALED_FRAME_BYTES) * 4) / 3
)

const DIGEST = /^[0-9a-f]{64}$/

/** The scope as structured data, its tenants sorted so the order the caller named them in does not matter. */
function canonicalScope(scope: EventScope): object {
  switch (scope.kind) {
    case 'tenant':
      return { kind: scope.kind, tenantId: scope.tenantId }
    case 'tenants':
      return { kind: scope.kind, tenantIds: [...scope.tenantIds].sort() }
    case 'all':
      return { kind: scope.kind }
  }
}

/** What the seal covers, as structured data: a field's content never moves the boundary of another. */
function canonical(
  scope: EventScope,
  filter: AuthEventsFilter,
  fromMs: number,
  toMs: number,
  store: string
): string {
  return JSON.stringify({
    domain: DOMAIN,
    version: VERSION,
    scope: canonicalScope(scope),
    window: [fromMs, toMs],
    types: filter.types === undefined ? null : [...filter.types].sort(),
    reasons: filter.reasons === undefined ? null : [...filter.reasons].sort(),
    userId: filter.userId ?? null,
    email: filter.email ?? null,
    ip: filter.ip ?? null,
    sessionFamily: filter.sessionFamily ?? null,
    plane: filter.plane ?? null,
    store
  })
}

/** The seal of a store cursor for one query. */
function seal(
  key: string,
  scope: EventScope,
  filter: AuthEventsFilter,
  window: readonly [number, number],
  store: string
): string {
  return hmacSha256(canonical(scope, filter, window[0], window[1], store), key)
}

/**
 * Seals a store cursor for the query that was read.
 *
 * @param key - The library's derived key.
 * @param scope - Which events the read covers.
 * @param filter - The filters of the read, as the store received them.
 * @param window - The window as instants.
 * @param store - The store's cursor.
 * @returns The cursor the caller receives.
 */
export function sealCursor(
  key: string,
  scope: EventScope,
  filter: AuthEventsFilter,
  window: readonly [number, number],
  store: string
): string {
  const mac = seal(key, scope, filter, window, store)
  return Buffer.from(JSON.stringify({ v: VERSION, c: store, m: mac }), 'utf8').toString('base64url')
}

/**
 * Opens a cursor the caller sent.
 *
 * @param key - The library's derived key.
 * @param scope - Which events the read covers.
 * @param filter - The filters of this read.
 * @param window - The window of this read as instants.
 * @param cursor - What the caller sent.
 * @returns The store's cursor, or `undefined` when the cursor does not parse or was issued for another query or scope: the
 *   read then starts at the first page.
 */
export function openCursor(
  key: string,
  scope: EventScope,
  filter: AuthEventsFilter,
  window: readonly [number, number],
  cursor: string
): string | undefined {
  let parsed: Record<string, unknown> | null
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    > | null
  } catch {
    return undefined
  }
  if (parsed === null) return undefined
  const { v, c, m } = parsed
  if (v !== VERSION || typeof c !== 'string' || typeof m !== 'string' || !DIGEST.test(m)) {
    return undefined
  }
  const expected = Buffer.from(seal(key, scope, filter, window, c), 'hex')
  return timingSafeEqual(expected, Buffer.from(m, 'hex')) ? c : undefined
}
