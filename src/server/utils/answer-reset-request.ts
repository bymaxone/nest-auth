/**
 * @fileoverview The flow shared by `forgot-password` and `resend-otp`: claim the resend cooldown,
 * look the account up, and issue a code when it exists, with one rule for what a failure may tell
 * the caller.
 *
 * Both routes acknowledge with 200 whether or not the account exists, so a failure reaches the
 * caller only if it cannot tell the caller anything about the address:
 *
 * - a failure BEFORE the account is known (the cooldown store, the account lookup) is the same for
 *   every address, because the cooldown is the first thing every request consults, ahead of any
 *   step that depends on the account, so it answers after the floor: `auth.service_unavailable` (503) when the
 *   cooldown store or the account lookup says it cannot answer, `auth.internal` (500) otherwise;
 * - a failure AFTER the account is known (issuing or storing the code) happens only for a
 *   registered address, so it is logged and the 200 acknowledgement stands;
 * - the cooldown this call took is released when the request answers an error for it (a failed
 *   lookup, or the runtime's refusal), so the retry a 500 invites is not refused for the rest of the
 *   window. A failure to issue or store the code keeps it: the response reports the cooldown left, so
 *   releasing it for registered addresses only would tell them apart. A send that fails after the
 *   response has left is detached and never releases it either.
 *
 * @layer Utility
 */

import type { Logger } from '@nestjs/common'

import type { CodeDelivery } from '../../shared/types/code-delivery.types'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { logStore } from '../observability/log-event'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { isServiceUnavailable } from '../redis/redis-outage'
import { isRefusal } from './object-prototype-guard'
import { readResendAvailable } from './resend-cooldown'
import { checked, pinned } from './settle'
import { sleep } from './sleep'

/** What {@link answerResetRequest} needs from the service that calls it. */
export interface ResetRequestDeps {
  readonly redis: Pick<AuthRedisService, 'setnx' | 'del' | 'ttl'>
  readonly logger: Logger
}

/** One reset request, described by the caller. */
export interface ResetRequest {
  /** The key the resend cooldown lives under, shared by both entry points. */
  readonly cooldownKey: string
  readonly cooldownSeconds: number
  /** Lifetime of what `issue` sends, told to every caller. */
  readonly expiresInSeconds: number
  /** The anti-enumeration floor, in milliseconds, measured from `start`. */
  readonly floorMs: number
  /** `Date.now()` taken when the request began. */
  readonly start: number
  /** Resolves the account, or `null` when there is none the request may act on. */
  readonly findAccount: () => Promise<{ id: string; status: string } | null>
  readonly isBlocked: (status: string) => boolean
  /** Issues and stores the code for the account; the mail itself is not awaited. */
  readonly issue: (userId: string) => Promise<void>
}

/**
 * Runs one reset request and waits out the floor on every exit.
 *
 * @returns The same two numbers for an address with an account and one without: the configured
 *   lifetime, and the cooldown left after this request.
 *
 * @throws {@link AuthException} `SERVICE_UNAVAILABLE` when the cooldown store or the account lookup
 *   cannot answer, `INTERNAL` when either fails otherwise.
 */
export async function answerResetRequest(
  deps: ResetRequestDeps,
  request: ResetRequest
): Promise<CodeDelivery> {
  const { redis, logger } = deps
  const { cooldownKey, start } = request
  const holdFloor = (): Promise<void> => sleep(Math.max(0, request.floorMs - (Date.now() - start)))
  // A release that fails is logged and never raised: the failure that called for it is the answer.
  const releaseCooldown = async (): Promise<void> => {
    try {
      await pinned(redis.del(cooldownKey))
    } catch (err: unknown) {
      logStore(logger, 'AUTH_STORE_FAILED', 'reset_cooldown_release', err)
    }
  }

  const { claimed, resendAvailableInSeconds } = await pinned(
    claimCooldown(deps, request, holdFloor)
  )
  // Silent success on a cooldown hit, with the same floor as every other exit, so the throttle
  // does not itself answer whether the account exists.
  const delivery = (): CodeDelivery =>
    checked({ expiresInSeconds: request.expiresInSeconds, resendAvailableInSeconds })
  if (!claimed) {
    await pinned(holdFloor())
    return checked(delivery())
  }

  let account: { id: string; status: string } | null
  try {
    account = await pinned(request.findAccount())
  } catch (err: unknown) {
    logStore(logger, 'AUTH_STORE_FAILED', 'reset_account_lookup', err)
    await pinned(releaseCooldown())
    await pinned(holdFloor())
    throw isServiceUnavailable(err) ? err : new AuthException(AUTH_ERROR_CODES.INTERNAL)
  }

  const { refusal } = await pinned(issueQuietly(logger, request, account))
  // An ordinary failure here happens only to a registered address, so the cooldown stays: released,
  // the next request would report a fresh one and tell that address apart from an unknown one. The
  // refusal of the runtime answers an error either way, and keeps releasing.
  if (refusal !== undefined) await pinned(releaseCooldown())
  await pinned(holdFloor())
  if (refusal !== undefined) throw refusal
  return checked(delivery())
}

/**
 * Claims the cooldown of the address, or reads what is left of the one already running. A store that cannot answer ends the
 * request, after the floor.
 */
async function claimCooldown(
  { redis, logger }: ResetRequestDeps,
  { cooldownKey, cooldownSeconds }: ResetRequest,
  holdFloor: () => Promise<void>
): Promise<{ claimed: boolean; resendAvailableInSeconds: number }> {
  try {
    const claimed = await pinned(redis.setnx(cooldownKey, cooldownSeconds))
    const resendAvailableInSeconds = claimed
      ? cooldownSeconds
      : await pinned(readResendAvailable(redis, cooldownKey))
    return checked({ claimed, resendAvailableInSeconds })
  } catch (err: unknown) {
    logStore(logger, 'AUTH_STORE_FAILED', 'reset_cooldown_store', err)
    await pinned(holdFloor())
    throw isServiceUnavailable(err) ? err : new AuthException(AUTH_ERROR_CODES.INTERNAL)
  }
}

/**
 * Issues the reset for an account that may receive one. A failure is logged, never raised: the answer must not depend
 * on it. The refusal of the runtime is reported, because it is raised once the floor has been paid.
 */
async function issueQuietly(
  logger: Logger,
  request: ResetRequest,
  account: { id: string; status: string } | null
): Promise<{ refusal: unknown }> {
  try {
    if (account && !request.isBlocked(account.status)) await pinned(request.issue(account.id))
    return checked({ refusal: undefined })
  } catch (err: unknown) {
    if (!isRefusal(err)) logStore(logger, 'AUTH_STORE_FAILED', 'reset_issue', err)
    return checked({ refusal: isRefusal(err) ? err : undefined })
  }
}
