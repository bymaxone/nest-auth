/**
 * @fileoverview The refusal the workspace access decision raises, carrying why the host is told
 * it was refused beside the code the caller is answered with.
 *
 * @layer Error
 */

import type { AUTH_ERROR_CODES } from './auth-error-codes'
import { AuthException } from './auth-exception'

/** The public codes a workspace access refusal answers with. */
export type WorkspaceRefusalCode =
  | typeof AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND
  | typeof AUTH_ERROR_CODES.WORKSPACE_PENDING_DELETION
  | typeof AUTH_ERROR_CODES.WORKSPACE_SUSPENDED
  | typeof AUTH_ERROR_CODES.INSUFFICIENT_WORKSPACE_ROLE

/**
 * Why the decision refused, as the host is told in `access.denied`. `not_member` also covers a
 * workspace that does not exist, which the resolution does not tell apart from one the caller does
 * not belong to.
 */
export type WorkspaceRefusalReason =
  'not_member' | 'pending_deletion' | 'suspended' | 'insufficient_role'

/**
 * An {@link AuthException} that also says why the access decision refused.
 *
 * The caller sees the code and, for a workspace pending deletion, the instant it becomes final: the
 * reason lives on the exception object and is never part of the response body, so it reaches only
 * the host's `access.denied` event.
 */
export class WorkspaceAccessRefusal extends AuthException {
  /**
   * @param refusalCode - The public code the caller is answered with.
   * @param reason - Why the decision refused.
   * @param details - What the answer carries under `error.details`.
   */
  constructor(
    readonly refusalCode: WorkspaceRefusalCode,
    readonly reason: WorkspaceRefusalReason,
    details?: Record<string, unknown>
  ) {
    super(refusalCode, details)
  }
}
