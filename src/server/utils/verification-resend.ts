/**
 * @fileoverview The answer of `resend-verification`: claim the resend cooldown, send a code when
 * the address needs one, and tell every caller the same two numbers.
 *
 * @layer Utility
 */

import type { Logger } from '@nestjs/common'

import { AUTH_CODE_RESEND_COOLDOWN_SECONDS } from '../../shared/constants/code-delivery'
import type { CodeDelivery } from '../../shared/types/code-delivery.types'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { releasingCooldownOnFailure } from '../services/otp.service'
import { checked, pinned } from './settle'
import { sleep } from './sleep'

/** One verification resend, described by the caller. */
export interface VerificationResend {
  /** The key the resend cooldown of the address lives under. */
  readonly cooldownKey: string
  /** Lifetime of the code, told to every caller. */
  readonly expiresInSeconds: number
  /** The anti-enumeration floor, in milliseconds, measured from `start`. */
  readonly floorMs: number
  /** `Date.now()` taken when the request began. */
  readonly start: number
  /** Sends a code if the address has an account waiting for one. */
  readonly send: () => Promise<unknown>
}

/**
 * Takes the resend cooldown of an address and runs `send` only when it was free. A send that throws releases
 * the cooldown it took. Answers whether this call took the cooldown.
 */
export async function runClaimedResend(
  redis: Pick<AuthRedisService, 'setnx' | 'del'>,
  logger: Logger,
  cooldownKey: string,
  send: () => Promise<unknown>
): Promise<boolean> {
  // Atomic NX: only one send per cooldown. SET NX EX is atomic — no TOCTOU race.
  const claimed = await pinned(redis.setnx(cooldownKey, AUTH_CODE_RESEND_COOLDOWN_SECONDS))
  if (claimed) await pinned(releasingCooldownOnFailure(redis, logger, cooldownKey, send))
  return claimed
}

/**
 * Runs one resend and waits out the floor before it answers. A send that throws releases the
 * cooldown it took.
 */
export async function answerVerificationResend(
  redis: Pick<AuthRedisService, 'setnx' | 'del'>,
  logger: Logger,
  resend: VerificationResend
): Promise<CodeDelivery> {
  const { cooldownKey, expiresInSeconds, floorMs, start, send } = resend
  await pinned(runClaimedResend(redis, logger, cooldownKey, send))
  await pinned(sleep(Math.max(0, floorMs - (Date.now() - start))))
  return checked({ expiresInSeconds, resendAvailableInSeconds: AUTH_CODE_RESEND_COOLDOWN_SECONDS })
}
