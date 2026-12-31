/**
 * @fileoverview Fans a workspace audit event out to the host's `onWorkspaceEvent` hook after the
 * change it describes has committed.
 *
 * @layer Service
 */

import { Inject, Injectable, Logger } from '@nestjs/common'

import type { HookContext, IAuthHooks } from '../interfaces/auth-hooks.interface'
import type { WorkspaceAuditEvent } from '../interfaces/workspace-audit.interface'
import { AuthHooksRef } from '../utils/auth-hooks-ref'
import { runDetached } from '../utils/run-detached'

/**
 * Delivers workspace events to the host.
 *
 * Delivery is best-effort and detached: a hook that is slow, throws or rejects never delays or
 * fails the operation that produced the event. A failure is logged through the module logger with
 * the hook name and the event type only: the event itself can carry an email address, so it is never
 * written to the log. This is a notification: where a repository write takes an `audit` field, the
 * row it persists is the record.
 */
@Injectable()
export class WorkspaceEventsService {
  private readonly logger = new Logger(WorkspaceEventsService.name)

  constructor(@Inject(AuthHooksRef) private readonly hooksRef: AuthHooksRef) {}

  /** The host's hooks, read from the module's binding when a hook is needed. */
  private get hooks(): IAuthHooks {
    return this.hooksRef.require()
  }

  /**
   * Hands an event to the `onWorkspaceEvent` hook, if the host defined one.
   *
   * @param event - The event to report.
   * @param context - Request metadata for the hook.
   */
  emit(event: WorkspaceAuditEvent, context: HookContext): void {
    runDetached(
      this.logger,
      () => this.hooks.onWorkspaceEvent?.(event, context),
      'onWorkspaceEvent'
    )
  }
}
