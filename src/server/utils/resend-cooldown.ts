/**
 * @fileoverview The resend cooldown of the flows that mail a code: its key, and the number of
 * seconds a caller is told to wait. Both are functions of the submitted address only.
 *
 * The cooldown is not only about mail volume. Every issuance rewrites the code record with
 * `attempts: 0`, so an entry point that can be called freely converts the 5-attempt ceiling into
 * 5 attempts per call. The entry points of one flow therefore share one key.
 *
 * @layer Utility
 */

import { AUTH_CODE_RESEND_COOLDOWN_SECONDS } from '../../shared/constants/code-delivery'
import type { CodeDelivery, CodeDeliveryFlow } from '../../shared/types/code-delivery.types'
import { logStore } from '../observability/log-event'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { checked, pinned } from './settle'

/** The key a flow's cooldown lives under, for the hashed `identifier` of an address. */
export function resendCooldownKey(flow: CodeDeliveryFlow, identifier: string): string {
  return `resend:${flow}:${identifier}`
}

/**
 * Seconds left on a cooldown, held within `0` and the cooldown itself: a key that is absent or
 * carries no expiry reads as `0`.
 */
export async function readResendAvailable(
  redis: Pick<AuthRedisService, 'ttl'>,
  cooldownKey: string
): Promise<number> {
  const remaining = await pinned(redis.ttl(cooldownKey))
  return checked(Math.min(Math.max(remaining, 0), AUTH_CODE_RESEND_COOLDOWN_SECONDS))
}

/**
 * Starts the cooldown of an address whose first code was just sent at sign-up, and describes it.
 * The account already exists by now, so a store that fails here is logged and never raised: the
 * answer then says no cooldown is running.
 */
export async function claimFirstCodeCooldown(
  redis: Pick<AuthRedisService, 'setnx' | 'ttl'>,
  logger: Parameters<typeof logStore>[0],
  request: { cooldownKey: string; expiresInSeconds: number; sent: boolean }
): Promise<CodeDelivery> {
  const { cooldownKey, expiresInSeconds, sent } = request
  let resendAvailableInSeconds = 0
  try {
    resendAvailableInSeconds =
      sent && (await pinned(redis.setnx(cooldownKey, AUTH_CODE_RESEND_COOLDOWN_SECONDS)))
        ? AUTH_CODE_RESEND_COOLDOWN_SECONDS
        : await pinned(readResendAvailable(redis, cooldownKey))
  } catch (err: unknown) {
    logStore(logger, 'AUTH_STORE_DEGRADED', 'register_resend_cooldown', err)
  }
  return checked({ expiresInSeconds, resendAvailableInSeconds })
}
