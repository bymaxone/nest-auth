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

/** An action begun by {@link AdminAuditRunner.open}, to be closed once it ends. */
export interface AdminAuditRecord {
  /**
   * Records how the action ended. A hook that fails is logged by outcome and changes nothing.
   *
   * @param outcome - `succeeded` or `failed`.
   * @param more - Facts added to the action's own details for this event.
   */
  close(outcome: 'succeeded' | 'failed', more?: AdminAuditEvent['details']): Promise<void>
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
    const record = await this.open(audited)
    let result: T
    try {
      result = await action()
    } catch (error) {
      await record.close('failed')
      throw error
    }
    await record.close('succeeded')
    return result
  }

  /**
   * Records `requested` and hands back the means to record how the action ended, for an action that
   * ends later than the call that began it, such as one the caller drives step by step.
   *
   * @param audited - What the action is.
   * @returns The record. Its `close` is best effort, as the closing event of {@link run}.
   * @throws {@link AuthException} `auth.audit_unavailable` with no `onAdminAction` hook, and
   *   `auth.audit_failed` when the hook throws or does not answer in time; nothing has run then.
   */
  async open(audited: AdminAuditedAction): Promise<AdminAuditRecord> {
    const hook = this.hooks.onAdminAction
    if (typeof hook !== 'function') throw new AuthException(AUTH_ERROR_CODES.AUDIT_UNAVAILABLE)
    const emit = (outcome: AdminAuditOutcome, more?: AdminAuditEvent['details']): Promise<void> =>
      within(() => hook.call(this.hooks, this.event(audited, outcome, more)))
    try {
      await emit('requested')
    } catch (cause) {
      throw new AuthException(AUTH_ERROR_CODES.AUDIT_FAILED, undefined, { cause })
    }
    return {
      close: (outcome, more) => this.settle(emit(outcome, more), outcome)
    }
  }

  /** The event for one step. */
  private event(
    audited: AdminAuditedAction,
    outcome: AdminAuditOutcome,
    more?: AdminAuditEvent['details']
  ): AdminAuditEvent {
    const details =
      audited.details === undefined && more === undefined
        ? undefined
        : { ...audited.details, ...more }
    return {
      action: audited.action,
      actor: audited.actor,
      target: audited.target,
      outcome,
      at: new Date().toISOString(),
      ...(details === undefined ? {} : { details })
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
