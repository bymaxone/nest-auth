/**
 * @fileoverview What a refused password login owes: the brute-force count, and the hooks that
 * announce the failure and the lockout it may have caused.
 *
 * @layer Utility
 */

import type { Logger } from '@nestjs/common'

import type { ResolvedOptions } from '../config/resolved-options'
import type { HookContext, IAuthHooks } from '../interfaces/auth-hooks.interface'
import { logEvent } from '../observability/log-event'
import type { AuthEventsRecorder } from '../services/auth-events.recorder'
import type { BruteForceService } from '../services/brute-force.service'
import { describeChannelStatus } from './describe-error'
import { detached, pinned } from './settle'
import { settleTogether } from './settle-writes'

/** Counts refused password logins and announces them through the host's hooks. */
export class LoginFailureReporter {
  constructor(
    private readonly bruteForce: BruteForceService,
    private readonly hooks: IAuthHooks | null,
    private readonly options: Pick<ResolvedOptions, 'bruteForce'>,
    private readonly logger: Logger,
    private readonly events: AuthEventsRecorder | null = null
  ) {}

  /**
   * Records a failed credential attempt against the brute-force counter, and emits the failure
   * hooks the moment they are due — including {@link IAuthHooks.onLockout} on the attempt that
   * crosses the threshold.
   *
   * The lockout signal has to be emitted here rather than on the *next* attempt: an attacker
   * who trips the lock and walks away would otherwise never produce the event, and the account
   * would sit locked with nothing having announced it.
   */
  async record(
    bfIdentifier: string,
    who: { email: string; tenantId: string; userId?: string },
    context: HookContext
  ): Promise<void> {
    const crossed = await pinned(this.bruteForce.recordFailure(bfIdentifier))
    // Both run, and the login_failed record is handed to the store first. With `events.mode:
    // 'required'` a refused append is raised only after the hooks and the second append were
    // attempted, so a store outage cannot swallow the lockout announcement; started together,
    // two appends that hang cost one `events.timeoutMs`, not two.
    await pinned(
      settleTogether([
        this.emit({ ...who, reason: 'invalid_credentials' }, context),
        this.announceLockout(crossed, bfIdentifier, who, context)
      ])
    )
  }

  /**
   * Announces a lockout: the `lockout` event once, for the failure that reached the threshold, and
   * {@link IAuthHooks.onLockout} for every failure that finds the account locked.
   *
   * The event does not depend on reading the lock back, so a store that cannot answer that read
   * costs the hook and nothing else. Both are attempted and the first refusal is raised after both.
   */
  private async announceLockout(
    crossed: boolean,
    bfIdentifier: string,
    who: { email: string; tenantId: string; userId?: string },
    context: HookContext
  ): Promise<void> {
    await pinned(
      settleTogether([
        this.fireLockoutHook(bfIdentifier, who, context),
        this.storeLockout(crossed, who, context)
      ])
    )
  }

  /** Stores the `lockout` event when the failure reached the threshold. */
  private async storeLockout(
    crossed: boolean,
    who: { email: string; tenantId: string; userId?: string },
    context: HookContext
  ): Promise<void> {
    if (crossed) {
      await pinned(
        this.store({ type: 'lockout', plane: 'dashboard', ...this.subject(who, context) })
      )
    }
  }

  /**
   * Fires {@link IAuthHooks.onLockout} when the failure just recorded found the window closed.
   *
   * The two reads here exist only to feed the hook, so a store that cannot answer them must cost
   * the hook and nothing else. The pre-check and `recordFailure` are the opposite — counting is
   * security state — and stay fail-closed.
   *
   * An unreadable flag leaves the lock unknown, so the hook is skipped. An unreadable TTL after
   * the flag read `true` leaves it confirmed: the hook is still owed, and the counter's own
   * lifetime, `windowSeconds`, is a truthful upper bound where `0` would read as "not locked".
   */
  private async fireLockoutHook(
    bfIdentifier: string,
    who: { email: string; tenantId: string; userId?: string },
    context: HookContext
  ): Promise<void> {
    if (!this.hooks?.onLockout) return

    let locked = false
    let retryAfterSeconds = this.options.bruteForce.windowSeconds
    try {
      locked = await pinned(this.bruteForce.isLockedOut(bfIdentifier))
      if (locked)
        retryAfterSeconds = await pinned(this.bruteForce.getRemainingLockoutSeconds(bfIdentifier))
    } catch (err: unknown) {
      // The library's own description of the failure: a store error's message can carry the host or the key.
      logEvent(this.logger, 'AUTH_LOCKOUT_STATE_UNREADABLE', { detail: describeChannelStatus(err) })
    }
    if (!locked) return

    this.fireAndForget(
      () => this.hooks?.onLockout?.({ ...who, retryAfterSeconds }, context),
      'onLockout'
    )
  }

  /** What an event of this attempt names: the account asked for, and the request that asked. */
  private subject(
    who: { email: string; tenantId: string; userId?: string },
    context: HookContext
  ): { email: string; tenantId: string; userId?: string; ip: string; userAgent: string } {
    return { ...who, ip: context.ip, userAgent: context.userAgent }
  }

  /**
   * Emits {@link IAuthHooks.onLoginFailed}, fire-and-forget, then records the failure. The hook
   * fires first, so a refused append in required mode still finds it told.
   */
  async emit(
    details: Parameters<NonNullable<IAuthHooks['onLoginFailed']>>[0],
    context: HookContext
  ): Promise<void> {
    this.fireAndForget(() => this.hooks?.onLoginFailed?.(details, context), 'onLoginFailed')
    await pinned(
      this.store({
        type: 'login_failed',
        plane: 'dashboard',
        ...this.subject(details, context),
        reason: details.reason
      })
    )
  }

  /** Records one event: detached in best-effort, awaited in required. */
  private async store(input: Parameters<AuthEventsRecorder['settle']>[0]): Promise<void> {
    if (this.events) await pinned(this.events.settle(input))
  }

  /**
   * Runs a hook without awaiting it and without letting it change the caller's outcome.
   *
   * Every hook on this interface is advisory: a consumer's SIEM being down must not turn a
   * refused login into a different refusal, nor a successful one into a failure.
   */
  private fireAndForget(run: () => Promise<void> | void, hook: keyof IAuthHooks): void {
    detached(run, (how) => {
      logEvent(this.logger, 'AUTH_HOOK_FAILED', { hook, how })
    })
  }
}
