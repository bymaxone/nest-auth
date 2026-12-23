/**
 * @fileoverview Parsing and bounds of what a caller sends to the workspace administration reads.
 *
 * Every range, limit and window has a hard ceiling and a value above it is refused with `auth.validation`,
 * never clamped. Nothing here reads an inherited property.
 *
 * @layer Admin
 */

import type { WorkspaceStatus } from '@bymax-one/nest-auth'

import { invalid, pageSize, readCursor, readTenantIds, text } from './account-admin-input'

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
  if (!Array.isArray(value) || value.length === 0 || value.length > WORKSPACE_STATUSES.length) {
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

/**
 * Reads the page of a member or invitation list.
 *
 * @param page - What the caller sent, or nothing.
 * @returns The cursor, when sent, and the limit, defaulted and at most 100.
 * @throws {@link AuthException} `auth.validation` for a cursor or limit out of bounds.
 */
export function readPageRequest(page: unknown): { cursor?: string; limit: number } {
  if (page === undefined) return { limit: pageSize(undefined) }
  if (typeof page !== 'object' || page === null) throw invalid()
  const source = page as Record<string, unknown>
  const cursor = readCursor(Object.hasOwn(source, 'cursor') ? source['cursor'] : undefined)
  const limit = pageSize(Object.hasOwn(source, 'limit') ? source['limit'] : undefined)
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
  if (typeof ref !== 'object' || ref === null) throw invalid()
  const source = ref as Record<string, unknown>
  return {
    tenantId: text(Object.hasOwn(source, 'tenantId') ? source['tenantId'] : undefined),
    workspaceId: text(Object.hasOwn(source, 'workspaceId') ? source['workspaceId'] : undefined)
  }
}
