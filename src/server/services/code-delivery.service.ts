/**
 * @fileoverview Reads what a code screen needs for an address, for an application that serves it
 * from a route of its own.
 *
 * @layer Service
 */

import { Inject, Injectable } from '@nestjs/common'

import type { CodeDelivery, CodeDeliveryFlow } from '../../shared/types/code-delivery.types'
import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { otpRecordSubject } from '../constants/tenant-email-subjects'
import { hmacSha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { normalizeEmail } from '../utils/normalize-email'
import { readResendAvailable, resendCooldownKey } from '../utils/resend-cooldown'
import { checked, pinned, PinnedAll } from '../utils/settle'
import { hasUnpairedSurrogate } from '../utils/unpaired-surrogate'

/**
 * Describes the code delivery of an address without issuing anything.
 *
 * The library ships no route for it. An application that mounts one must rate-limit it like the
 * other public auth routes: it is a read keyed by an address the caller chose.
 */
@PinnedAll()
@Injectable()
export class CodeDeliveryService {
  constructor(
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions,
    private readonly redis: AuthRedisService
  ) {}

  /**
   * One Redis `TTL` on the flow's cooldown key and no repository read.
   *
   * @param flow - Which code the screen is waiting for.
   * @param ref - The tenant the flow would resolve for the request, and the address as typed.
   * @returns The configured lifetime and the cooldown left, `0` when none is running.
   * @throws {@link AuthException} with `VALIDATION` when the tenant or the address holds an unpaired
   *   surrogate, which would hash as U+FFFD and read another identifier's cooldown.
   */
  async describe(
    flow: CodeDeliveryFlow,
    ref: { tenantId: string; email: string }
  ): Promise<CodeDelivery> {
    for (const field of ['tenantId', 'email'] as const) {
      if (hasUnpairedSurrogate(ref[field])) {
        throw new AuthException(AUTH_ERROR_CODES.VALIDATION, [
          { field, message: `${field} must not contain an unpaired surrogate` }
        ])
      }
    }
    const identifier = hmacSha256(
      otpRecordSubject(ref.tenantId, normalizeEmail(ref.email)),
      this.options.hmacKey
    )
    const resendAvailableInSeconds = await pinned(
      readResendAvailable(this.redis, resendCooldownKey(flow, identifier))
    )
    return checked({
      expiresInSeconds: codeLifetimeSeconds(flow, this.options),
      resendAvailableInSeconds
    })
  }
}

/** The configured lifetime of what a flow mails: the reset flow follows its configured method. */
export function codeLifetimeSeconds(flow: CodeDeliveryFlow, options: ResolvedOptions): number {
  if (flow === 'email_verification') return options.emailVerification.otpTtlSeconds
  const { method, otpTtlSeconds, tokenTtlSeconds } = options.passwordReset
  return method === 'token' ? tokenTtlSeconds : otpTtlSeconds
}
