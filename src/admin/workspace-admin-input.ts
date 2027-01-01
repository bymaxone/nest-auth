/**
 * @fileoverview Parsing and bounds of what a caller sends to the workspace administration reads.
 *
 * Every range, limit and window has a hard ceiling and a value above it is refused with `auth.validation`,
 * never clamped.
 *
 * @layer Admin
 */

import type { WorkspaceStatus } from '@bymax-one/nest-auth'

import {
  invalid,
  optionalInput,
  pageSize,
  readCursor,
  readTenantIds,
  text
} from './account-admin-input'

/** The states a workspace can be in, in the order the counts report them. */
export const WORKSPACE_STATUSES: readonly WorkspaceStatus[] = [
  'active',
  'pending_deletion',
  'suspended',
  'deleted'
]

/** The most owners a summary lists. */
export const MAX_OWNERS_PER_ROW = 3

/** The filters of a workspace list, as the repository takes them. */
export interface WorkspaceFilters {
  query?: string
  statuses?: WorkspaceStatus[]
  cursor?: string
  limit: number
}

/** What a caller may send to a workspace list. `tenantId` is read apart, by the scope check. */
export interface RawWorkspaceListParams {
  query?: unknown
  statuses?: unknown
  cursor?: unknown
  limit?: unknown
  tenantIds?: unknown
}

function isStatus(value: string): value is WorkspaceStatus {
  return WORKSPACE_STATUSES.includes(value as WorkspaceStatus)
}

function readStatuses(value: unknown): WorkspaceStatus[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length === 0) {
    throw invalid()
  }
  const out: WorkspaceStatus[] = []
  for (const item of value as unknown[]) {
    if (typeof item !== 'string' || !isStatus(item) || out.includes(item)) throw invalid()
    out.push(item)
  }
  return out
}

/**
 * Reads the filters and the page of a workspace list.
 *
 * @param raw - What the caller sent.
 * @returns The filters, with the limit defaulted.
 * @throws {@link AuthException} `auth.validation` for a filter out of bounds.
 */
export function readWorkspaceFilters(raw: RawWorkspaceListParams): WorkspaceFilters {
  if (typeof raw !== 'object' || raw === null) throw invalid()
  const query = raw.query === undefined ? undefined : text(raw.query)
  const statuses = readStatuses(raw.statuses)
  const cursor = readCursor(raw.cursor)
  return {
    ...(query === undefined ? {} : { query }),
    ...(statuses === undefined ? {} : { statuses }),
    ...(cursor === undefined ? {} : { cursor }),
    limit: pageSize(raw.limit)
  }
}

/**
 * Reads `tenantIds`: absent, or 1 to 50 distinct tenants.
 *
 * @param value - What the caller sent.
 * @returns The tenants, or `undefined` for every tenant.
 * @throws {@link AuthException} `auth.validation` for an empty list, one above 50 or a duplicate.
 */
export function readWorkspaceTenantIds(value: unknown): string[] | undefined {
  const ids = readTenantIds(value)
  if (ids !== undefined && new Set(ids).size !== ids.length) throw invalid()
  return ids
}

/** An own property's value (an own accessor still runs); a value found only on the prototype is refused. */
function ownOrAbsent(source: Record<string, unknown>, key: string): unknown {
  if (Object.hasOwn(source, key)) return source[key]
  if (key in source) throw invalid()
  return undefined
}

/**
 * Reads the page of a member or invitation list.
 *
 * @param page - What the caller sent, or nothing.
 * @returns The cursor, when sent, and the limit, defaulted and at most 100.
 * @throws {@link AuthException} `auth.validation` for a cursor or limit out of bounds.
 *   An inherited `cursor` or `limit` is refused; an own accessor is read.
 */
export function readPageRequest(page: unknown): { cursor?: string; limit: number } {
  if (page === undefined) return { limit: pageSize(undefined) }
  if (typeof page !== 'object' || page === null) throw invalid()
  const source = page as Record<string, unknown>
  const cursor = readCursor(ownOrAbsent(source, 'cursor'))
  const limit = pageSize(ownOrAbsent(source, 'limit'))
  return { ...(cursor === undefined ? {} : { cursor }), limit }
}

/**
 * Reads the two halves of a workspace reference.
 *
 * @param ref - What the caller sent.
 * @returns The tenant and the workspace, each 1 to 128 printable characters.
 * @throws {@link AuthException} `auth.validation` for anything else.
 */
export function readWorkspaceRef(ref: unknown): { tenantId: string; workspaceId: string } {
  // A value that is no object reads no own key, so both halves come back undefined and `text` refuses them.
  const source = Object(ref) as Record<string, unknown>
  return {
    tenantId: text(Object.hasOwn(source, 'tenantId') ? source['tenantId'] : undefined),
    workspaceId: text(Object.hasOwn(source, 'workspaceId') ? source['workspaceId'] : undefined)
  }
}

/** The longest suspension reason, in characters. */
export const MAX_REASON_LENGTH = 500

const REASON = new RegExp(`^[^\\p{Cc}\\p{Cs}]{1,${MAX_REASON_LENGTH}}$`, 'u')

/**
 * Reads the optional reason of a suspension: absent, or one to {@link MAX_REASON_LENGTH} characters with no
 * control character and no unpaired surrogate.
 *
 * @param input - What the caller passed, or nothing.
 * @returns The reason, or `undefined` when none was given.
 * @throws {@link AuthException} `auth.validation` for a reason that is not a string, is empty or too long.
 *   An input that is neither absent, `null` nor an object is refused, and so is an inherited `reason`; an own
 *   accessor is read.
 */
export function readReason(input: unknown): string | undefined {
  const source = (optionalInput(input) ?? {}) as Record<string, unknown>
  const reason = ownOrAbsent(source, 'reason')
  if (reason === undefined) return undefined
  if (typeof reason !== 'string' || !REASON.test(reason)) throw invalid()
  return reason
}
