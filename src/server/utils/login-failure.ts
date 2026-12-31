/**
 * @fileoverview What a refused password login owes: the brute-force count, and the hooks that
 * announce the failure and the lockout it may have caused.
 *
 * @layer Utility
 */

import type { Logger } from '@nestjs/common'

import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { HookContext, IAuthHooks } from '../interfaces/auth-hooks.interface'
import { logEvent } from '../observability/log-event'
import type { AuthEventsRecorder } from '../services/auth-events.recorder'
import type { BruteForceService } from '../services/brute-force.service'
import type { HooksSource } from './auth-hooks-ref'
import { describeChannelStatus } from './describe-error'
import { detached, pinned } from './settle'
import { settleTogether } from './settle-writes'

/** Counts refused password logins and announces them through the host's hooks. */
export class LoginFailureReporter {
  constructor(
    private readonly bruteForce: BruteForceService,
    private readonly hooksSource: HooksSource,
    private readonly options: Pick<ResolvedOptions, 'bruteForce'>,
    private readonly logger: Logger,
    private readonly events: AuthEventsRecorder | null = null
  ) {}

  private get hooks(): IAuthHooks | null {
    return this.hooksSource.get()
  }

  /**
   * Counts a failed credential attempt and announces it: {@link IAuthHooks.onLoginFailed} and the
   * `login_failed` event, and, for the attempt that reaches the threshold, the lockout.
   *
   * An attempt that finds the counter already past the threshold is not announced as a failure. It
   * is answered by {@link refuseLocked}, the same function that answers a correct guess made after
   * the limit, so the two cannot be told apart by what they write or how long they take.
   *
   * The lockout signal has to be emitted here rather than on the *next* attempt: an attacker
   * who trips the lock and walks away would otherwise never produce the event, and the account
   * would sit locked with nothing having announced it.
   *
   * @param options - `logRefusal` writes the `AUTH_LOGIN_INVALID_CREDENTIALS` log line for the
   *   refusal, after the locked check and before the appends.
   * @throws {@link AuthException} `ACCOUNT_LOCKED` for an attempt over the limit.
   */
  async record(
    bfIdentifier: string,
    who: { email: string; tenantId: string; userId?: string },
    context: HookContext,
    options: { logRefusal?: boolean } = {}
  ): Promise<void> {
    const { crossed, locked } = await pinned(this.bruteForce.settleFailure(bfIdentifier))
    if (locked) await pinned(this.refuseLocked(bfIdentifier, who, context))
    // Written before the appends: with `events.mode: 'required'` a refused append raises out of
    // this method, and the refusal is still on the log.
    if (options.logRefusal)
      logEvent(this.logger, 'AUTH_LOGIN_INVALID_CREDENTIALS', { plane: 'dashboard' })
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
   * Settles a correct password against the counter. At the threshold the password is not told to
   * be right: the answer is the one {@link refuseLocked} gives, and the counter is left as it is.
   *
   * The counter is only read here, because the caller resets it after the checks that follow a
   * correct password.
   *
   * @throws {@link AuthException} `ACCOUNT_LOCKED` when the counter is at the threshold.
   */
  async admit(
    bfIdentifier: string,
    who: { email: string; tenantId: string; userId?: string },
    context: HookContext
  ): Promise<void> {
    const { locked } = await pinned(this.bruteForce.settleSuccess(bfIdentifier, { reset: false }))
    if (locked) await pinned(this.refuseLocked(bfIdentifier, who, context))
  }

  /**
   * Answers an attempt on a locked account: the `locked_out` failure, and `ACCOUNT_LOCKED` with the
   * seconds left. The pre-check, an attempt over the limit and a correct password found at the
   * limit all end here, so what an attacker sees does not depend on which guess was right.
   *
   * @throws {@link AuthException} `ACCOUNT_LOCKED`, always.
   */
  async refuseLocked(
    bfIdentifier: string,
    who: { email: string; tenantId: string; userId?: string },
    context: HookContext
  ): Promise<never> {
    logEvent(this.logger, 'AUTH_LOGIN_LOCKED', { plane: 'dashboard' })
    const retryAfterSeconds = await pinned(this.bruteForce.getRemainingLockoutSeconds(bfIdentifier))
    await pinned(
      this.emit({ email: who.email, tenantId: who.tenantId, reason: 'locked_out' }, context)
    )
    throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_LOCKED, { retryAfterSeconds })
  }

  /**
   * Announces a lockout, once, for the failure that reached the threshold: the `lockout` event and
   * {@link IAuthHooks.onLockout}. Failures after it are answered as locked and announce nothing.
   *
   * The event does not depend on reading the TTL back, so a store that cannot answer that read
   * costs the hook its exact seconds and nothing else. Both are attempted and the first refusal is
   * raised after both.
   */
  private async announceLockout(
    crossed: boolean,
    bfIdentifier: string,
    who: { email: string; tenantId: string; userId?: string },
    context: HookContext
  ): Promise<void> {
    if (!crossed) return
    await pinned(
      settleTogether([
        this.fireLockoutHook(bfIdentifier, who, context),
        this.store({ type: 'lockout', plane: 'dashboard', ...this.subject(who, context) })
      ])
    )
  }

  /**
   * Fires {@link IAuthHooks.onLockout} for the failure that closed the window.
   *
   * The read here exists only to feed the hook, so a store that cannot answer it must cost the hook
   * its exact seconds and nothing else. The count itself is security state and stays fail-closed.
   * The lock is known, since this failure closed it, so an unreadable TTL gives the counter's own
   * lifetime, `windowSeconds`, a truthful upper bound. A TTL that was read and is `0` is passed on
   * as it is: the lock has ended since, and the hook still runs because the lock did happen.
   */
  private async fireLockoutHook(
    bfIdentifier: string,
    who: { email: string; tenantId: string; userId?: string },
    context: HookContext
  ): Promise<void> {
    if (!this.hooks?.onLockout) return

    let retryAfterSeconds = this.options.bruteForce.windowSeconds
    try {
      retryAfterSeconds = await pinned(this.bruteForce.getRemainingLockoutSeconds(bfIdentifier))
    } catch (err: unknown) {
      // The library's own description of the failure: a store error's message can carry the host or the key.
      logEvent(this.logger, 'AUTH_LOCKOUT_STATE_UNREADABLE', { detail: describeChannelStatus(err) })
    }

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
