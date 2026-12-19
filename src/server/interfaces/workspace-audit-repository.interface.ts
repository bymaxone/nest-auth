/**
 * @fileoverview The workspace audit port: where a host's audit rows are read from, and where the
 * library appends the events that ride on no repository write.
 *
 * The port is optional. Providing it under `BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY` mounts
 * `GET workspaces/:workspaceId/audit` and enables {@link WorkspaceAuditService}; without it neither
 * exists. The rows are the ones the mutating ports already persist in their own transaction (their
 * `audit` field), so a host's existing audit table can back it.
 *
 * @layer Interface
 */

import type { WorkspaceAuditEvent } from './workspace-audit.interface'

/** The event types a row of the audit trail can carry. */
export type WorkspaceAuditType = WorkspaceAuditEvent['type']

/** An audit event as the port stores and returns it: the event and the id the store gave it. */
export type StoredWorkspaceAuditEvent = WorkspaceAuditEvent & {
  /** Unique within the tenant; breaks ties between rows of the same instant. */
  id: string
}

/** A stored event with the name of the workspace it belongs to, for a read that spans workspaces. */
export type StoredWorkspaceAuditEventWithWorkspace = StoredWorkspaceAuditEvent & {
  /** The workspace's name now, not at the instant of the event. */
  workspaceName: string
}

/**
 * What every audit read filters by. The service resolves it before it reaches the port, so a
 * repository never sees an unbounded window.
 */
export interface WorkspaceAuditFilter {
  /** Inclusive lower bound of `at`, an ISO-8601 instant. */
  from: string
  /** Exclusive upper bound of `at`, an ISO-8601 instant. */
  to: string
  /** When present, only events of these types. Never empty. */
  types?: readonly WorkspaceAuditType[]
  /** When present, only events whose `actorUserId` is this id. */
  actorUserId?: string
  /**
   * When present, only events about this member: the event's `userId`, or `toUserId` for
   * `ownership.transferred`.
   */
  subjectUserId?: string
}

/**
 * Where a page resumes. The library, not the repository, issues the cursor the client sees, so the
 * cursor is bound to the workspace no matter what the host stores; the repository receives the
 * position the cursor named and nothing else.
 */
export interface WorkspaceAuditPosition {
  /**
   * The `at` of the last row of the previous page, as the canonical millisecond ISO-8601 instant
   * (`Date#toISOString`), not the text the repository stored.
   */
  at: string
  /** The `id` of that row. */
  id: string
}

/**
 * Where a cross-tenant page resumes. An event `id` is unique only inside its tenant, so two tenants
 * can hold an event with the same `at` and `id`; the tenant is the last key of the order, and a
 * resume position carries all three.
 */
export interface WorkspaceAuditCrossTenantPosition extends WorkspaceAuditPosition {
  /** The `tenantId` of the last row of the previous page. */
  tenantId: string
}

/** Input to {@link IWorkspaceAuditRepository.list}. */
export interface ListWorkspaceAuditParams extends WorkspaceAuditFilter {
  /** The tenant of the workspace. */
  tenantId: string
  /** The workspace whose trail is read. */
  workspaceId: string
  /** The last row of the previous page; absent for the first page. */
  after?: WorkspaceAuditPosition
  /** Page size, 1 to 100. */
  limit: number
}

/** Input to {@link IWorkspaceAuditRepository.listForTenant}. */
export interface ListTenantAuditParams extends WorkspaceAuditFilter {
  /** The tenant whose workspaces are read. */
  tenantId: string
  /** The last row of the previous page; absent for the first page. */
  after?: WorkspaceAuditPosition
  /** Page size, 1 to 100. */
  limit: number
}

/** Input to {@link IWorkspaceAuditRepository.listAcrossTenants}. */
export interface ListAllAuditParams extends WorkspaceAuditFilter {
  /**
   * The last row of the previous page; absent for the first page. The order is `at` descending, then
   * `id` descending, then `tenantId` descending, and the page resumes strictly after this triple.
   */
  after?: WorkspaceAuditCrossTenantPosition
  /** Page size, 1 to 100. */
  limit: number
}

/** One page of audit rows. */
export interface WorkspaceAuditPage<T> {
  /** The rows of this page, newest first: `at` descending, then `id` descending. */
  items: T[]
  /** `null` on the last page; anything else says another page may follow. */
  nextCursor: string | null
}

/**
 * Reads, and for three events writes, the audit trail of the workspace layer.
 *
 * Every read is newest first, by `at` and then by `id`, both descending, over `from <= at < to`.
 * `listAcrossTenants` crosses tenants, whose ids may repeat, so it adds `tenantId`, descending, as the
 * last key.
 */
export interface IWorkspaceAuditRepository {
  /**
   * Stores an event that no mutating port method persists: `member.invited`, `invitation.resent`
   * or `invitation.revoked`. The library calls it best-effort after the invitation is published,
   * so a failure is logged by code and never fails the request.
   *
   * @param event - The event, with no id; the store assigns one.
   */
  append(event: WorkspaceAuditEvent): Promise<void>

  /**
   * Lists one workspace's trail.
   *
   * Scope by BOTH `tenantId` and `workspaceId`, and return only rows of that workspace.
   *
   * @param params - The workspace, the filter, and where to resume.
   * @returns A page, newest first.
   */
  list(params: ListWorkspaceAuditParams): Promise<WorkspaceAuditPage<StoredWorkspaceAuditEvent>>

  /**
   * Lists the trail of every workspace of one tenant. No route reads it: an application's own
   * administrative controller does, after it has authorized the caller. Scope by `tenantId`: the
   * library drops a row of another tenant, but a repository must not return one.
   *
   * @param params - The tenant, the filter, and where to resume.
   * @returns A page, newest first, each row with its workspace's name.
   */
  listForTenant?(
    params: ListTenantAuditParams
  ): Promise<WorkspaceAuditPage<StoredWorkspaceAuditEventWithWorkspace>>

  /**
   * Lists the trail of every workspace of every tenant. No route reads it: an application's own
   * platform controller does, after it has authorized the caller.
   *
   * @param params - The filter, and where to resume.
   * @returns A page, newest first, each row with its workspace's name.
   */
  listAcrossTenants?(
    params: ListAllAuditParams
  ): Promise<WorkspaceAuditPage<StoredWorkspaceAuditEventWithWorkspace>>
}
