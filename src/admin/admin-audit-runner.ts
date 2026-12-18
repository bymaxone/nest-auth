/**
 * @fileoverview The one place an administrative write is audited around.
 *
 * @layer Admin
 */

import { Inject, Injectable, Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES, AuthException, BYMAX_AUTH_HOOKS } from '@bymax-one/nest-auth'
import type {
  AdminAuditActor,
  AdminAuditEvent,
  AdminAuditOutcome,
  AdminAuditTarget,
  IAuthHooks
} from '@bymax-one/nest-auth'

import { boundedRace } from './bounded-race'

/** How long the `requested` event, and each later one, may take to be recorded, in milliseconds. */
export const ADMIN_AUDIT_TIMEOUT_MS = 5000

/** What an audited action is: its name, its caller, what it acts on, and facts safe to keep. */
export interface AdminAuditedAction {
  /** `auth.<object>.<verb>`. */
  action: string
  /** The caller, from `assertActor`. */
  actor: AdminAuditActor
  /** What it acts on. */
  target: AdminAuditTarget
  /** Facts for the trail: never an email, a password or a raw IP address. */
  details?: AdminAuditEvent['details']
}

/** Waits for `step`, and gives up after the audit timeout. Rejects when `step` does or time runs out. */
async function within(step: () => Promise<void> | void): Promise<void> {
  const bounded = await boundedRace(async () => {
    await step()
  }, ADMIN_AUDIT_TIMEOUT_MS)
  if ('timedOut' in bounded) throw new Error('The audit hook did not answer in time.')
}

/**
 * Runs an administrative write between its audit events, so no method can forget a step.
 *
 * The `requested` event is recorded first and awaited. A host with no `onAdminAction` hook answers
 * `503 auth.audit_unavailable`; a hook that throws or does not answer in time answers
 * `503 auth.audit_failed`; neither runs the action. `succeeded` or `failed` follows once the action
 * ends, best effort: a hook that fails then is logged and changes nothing.
 */
@Injectable()
export class AdminAuditRunner {
  private readonly logger = new Logger('BymaxAuthAdmin')

  constructor(@Inject(BYMAX_AUTH_HOOKS) private readonly hooks: IAuthHooks) {}

  /**
   * Audits and runs one action.
   *
   * @param audited - What the action is.
   * @param action - The write. It runs only once `requested` is recorded.
   * @returns What the write returned. Its error, if it throws, is rethrown after `failed` is recorded.
   */
  async run<T>(audited: AdminAuditedAction, action: () => Promise<T>): Promise<T> {
    const hook = this.hooks.onAdminAction
    if (typeof hook !== 'function') throw new AuthException(AUTH_ERROR_CODES.AUDIT_UNAVAILABLE)
    const emit = (outcome: AdminAuditOutcome): Promise<void> =>
      within(() => hook.call(this.hooks, this.event(audited, outcome)))
    try {
      await emit('requested')
    } catch (cause) {
      throw new AuthException(AUTH_ERROR_CODES.AUDIT_FAILED, undefined, { cause })
    }
    let result: T
    try {
      result = await action()
    } catch (error) {
      await this.settle(emit('failed'), 'failed')
      throw error
    }
    await this.settle(emit('succeeded'), 'succeeded')
    return result
  }

  /** The event for one step. */
  private event(audited: AdminAuditedAction, outcome: AdminAuditOutcome): AdminAuditEvent {
    return {
      action: audited.action,
      actor: audited.actor,
      target: audited.target,
      outcome,
      at: new Date().toISOString(),
      ...(audited.details === undefined ? {} : { details: audited.details })
    }
  }

  /** Waits for a closing event; a failure is logged by outcome alone and changes nothing. */
  private async settle(written: Promise<void>, outcome: AdminAuditOutcome): Promise<void> {
    try {
      await written
    } catch {
      // The hook's error is the host's text, so it is not logged: the outcome is a closed set.
      if (outcome === 'failed') this.logger.warn('AUTH_ADMIN_AUDIT_WRITE_FAILED outcome=failed')
      else this.logger.warn('AUTH_ADMIN_AUDIT_WRITE_FAILED outcome=succeeded')
    }
  }
}
