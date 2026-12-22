/**
 * @fileoverview The one capability over the verification code the `admin` subpath receives: sending an
 * account a code under the cooldown of the account's own resend request. It takes the tenant from the
 * account it is given and never asks the tenant resolver. The token is not public surface.
 *
 * @layer Service
 */

import { Logger } from '@nestjs/common'
import type { Provider } from '@nestjs/common'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import type { IEmailProvider } from '../interfaces/email-provider.interface'
import type { IUserRepository } from '../interfaces/user-repository.interface'
import { NoOpEmailProvider } from '../providers/no-op-email.provider'
import { AuthRedisService } from '../redis/auth-redis.service'
import { OtpService } from '../services/otp.service'
import { normalizeEmail } from './normalize-email'
import { resendCooldownKey } from './resend-cooldown'
import { pinned } from './settle'
import { sendToUnverified, verificationIdentifier } from './verification-code-sender'
import { runClaimedResend } from './verification-resend'

/** The tenant and the address a send names. */
export interface VerificationSendRef {
  tenantId: string
  email: string
}

/** The send, as the main entry binds it. */
export interface VerificationSend {
  /**
   * Takes the address's resend cooldown and, when it was free and the account is still unverified, hands a
   * fresh code to the email provider. Answers whether a message was handed over: `false` for a cooldown
   * already taken, an account that is gone or verified, no provider (the built-in no-operation provider counts
   * as none) and a code that could not be stored.
   * A send that throws releases the cooldown it took.
   */
  resend(ref: VerificationSendRef): Promise<boolean>
}

/**
 * Injection token of {@link VerificationSend}. A registered symbol rather than a private one: the `admin`
 * bundle may not import this module, and declares the same key itself.
 */
export const BYMAX_AUTH_VERIFICATION_SEND = Symbol.for('@bymax-one/nest-auth:verification-send')

/** Binds the token to the send of the account's own resend request. */
export const VERIFICATION_SEND: Provider = {
  provide: BYMAX_AUTH_VERIFICATION_SEND,
  inject: [
    BYMAX_AUTH_OPTIONS,
    GUARDED_USER_REPOSITORY,
    { token: BYMAX_AUTH_EMAIL_PROVIDER, optional: true },
    AuthRedisService,
    OtpService
  ],
  useFactory: (
    options: { hmacKey: string; emailVerification: { otpTtlSeconds: number } },
    userRepo: IUserRepository,
    emailProvider: IEmailProvider | null | undefined,
    redis: AuthRedisService,
    otp: OtpService
  ): VerificationSend => {
    const logger = new Logger('VerificationSend')
    const deps = { options, userRepo, emailProvider, otp, logger }
    return {
      resend: async ({ tenantId, email: raw }): Promise<boolean> => {
        const email = normalizeEmail(raw)
        const cooldownKey = resendCooldownKey(
          'email_verification',
          verificationIdentifier(options.hmacKey, tenantId, email)
        )
        let outcome: Awaited<ReturnType<typeof sendToUnverified>>
        const claimed = await pinned(
          runClaimedResend(redis, logger, cooldownKey, async () => {
            outcome = await pinned(sendToUnverified(deps, tenantId, email))
          })
        )
        // The built-in no-operation provider only logs: the code is stored and the cooldown held as for any
        // provider, but nothing reached the account. A subclass is a host's own and counts as delivering.
        const logsOnly = emailProvider?.constructor === NoOpEmailProvider
        return claimed && outcome === 'handed' && !logsOnly
      }
    }
  }
}
