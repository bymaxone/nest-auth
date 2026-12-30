/**
 * @fileoverview What the account deletion service reads and refuses outside its own state: the
 * errors for a repository that lacks a scheduling method, the check that a row carries the deletion
 * columns, the hook context of a deletion no request made, and the shape of a judged workspace plan.
 *
 * @layer Service
 */

import type { AuthException } from '../errors/auth-exception'
import type { HookContext } from '../interfaces/auth-hooks.interface'
import type { AuthUser } from '../interfaces/user-repository.interface'

/**
 * Refuses a call whose repository method is absent. The boot check requires the three methods only
 * while `graceDays` is above 0, so rows scheduled earlier can outlive a host that lowered it to 0
 * and dropped them; a clear error beats a result that reads as "nothing to do".
 */
export function missingPort(name: string): never {
  throw new Error(
    `The user repository has no ${name}, which a scheduled account deletion needs: ` +
      'implement it, or clear the scheduled rows before lowering accountDeletion.graceDays to 0.'
  )
}

/** The stable code an {@link AuthException} carries in its body. */
export function errorCode(err: AuthException): unknown {
  return (err.getResponse() as { error?: { code?: unknown } }).error?.code
}

/**
 * Refuses a row that was read without the deletion columns, before anything is written: a due
 * date written beside a row the library cannot read it from would never be honoured.
 */
export function assertDeletionColumns(user: AuthUser): void {
  if (user.deletionScheduledAt === undefined || user.deletionStartedAt === undefined) {
    throw new Error(
      'The user repository returned a row without deletionScheduledAt and deletionStartedAt, ' +
        'which accountDeletion.graceDays above 0 needs: return null for a row with no schedule.'
    )
  }
}

/** A hook context for a deletion no request made, such as a host job's. */
export function systemContext(user: AuthUser): HookContext {
  return {
    plane: 'dashboard',
    userId: user.id,
    tenantId: user.tenantId,
    ip: '',
    userAgent: '',
    sanitizedHeaders: {}
  }
}

/** The judged workspace entries: the step that carries them out, and the workspace ids it covers. */
export interface ResolutionPlan {
  readonly apply: (context: HookContext) => Promise<void>
  readonly applied: ReadonlySet<string>
}

/** The step of a deletion that has no workspace to resolve. */
export const NOTHING = async (): Promise<void> => undefined
