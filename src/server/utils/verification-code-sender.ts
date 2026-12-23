/**
 * @fileoverview Mints and sends one email-verification code: the part of the public resend and of the
 * administrative one that is the same. The route and the capability each wrap it in their own answer.
 *
 * @layer Utility
 */

import type { Logger } from '@nestjs/common'

import { otpRecordSubject } from '../constants/tenant-email-subjects'
import { hmacSha256 } from '../crypto/secure-token'
import type { IEmailProvider } from '../interfaces/email-provider.interface'
import type { IUserRepository } from '../interfaces/user-repository.interface'
import { logDelivery, logEvent } from '../observability/log-event'
import type { OtpService } from '../services/otp.service'
import { storeVerificationCode } from '../services/otp.service'
import { sendDetached } from './detached-send'
import { sendWithLocale } from './email-locale'
import { pinned } from './settle'
import { tenantScoped } from './tenant-scoped'

/** What the sender reads. */
export interface VerificationSenderDeps {
  /** The key the code's record identifier is derived under, and the lifetime of the code. */
  readonly options: {
    readonly hmacKey: string
    readonly emailVerification: { readonly otpTtlSeconds: number }
  }
  readonly userRepo: Pick<IUserRepository, 'findByEmail' | 'getLocale'>
  readonly emailProvider: Pick<IEmailProvider, 'sendEmailVerificationOtp'> | null | undefined
  readonly otp: OtpService
  readonly logger: Logger
}

/**
 * How one send ended. `handed` means the message was passed to the email provider, which is not a delivery;
 * `no_provider` means none is configured; `not_stored` means the code could not be kept, so none was sent.
 */
export type VerificationSendOutcome = 'handed' | 'no_provider' | 'not_stored'

/** The record identifier of an address's verification code, shared by the code and its resend cooldown. */
export function verificationIdentifier(hmacKey: string, tenantId: string, email: string): string {
  return hmacSha256(otpRecordSubject(tenantId, email), hmacKey)
}

/** Stores a fresh six-digit code for the address and hands it to the email provider without awaiting it. */
export async function sendVerificationCode(
  deps: VerificationSenderDeps,
  tenantId: string,
  email: string,
  userId: string
): Promise<VerificationSendOutcome> {
  const { emailProvider: provider, logger } = deps
  if (!provider) {
    logEvent(logger, 'AUTH_PROVIDER_MISSING', { flow: 'email_verification_otp' })
    return 'no_provider'
  }
  const identifier = verificationIdentifier(deps.options.hmacKey, tenantId, email)
  const otp = deps.otp.generate(6) // emailVerification has no otpLength: fixed 6 digits
  const { otpTtlSeconds: ttl } = deps.options.emailVerification
  if (!(await pinned(storeVerificationCode(deps.otp, logger, identifier, otp, ttl))))
    return 'not_stored'
  sendDetached(
    () =>
      sendWithLocale(deps.userRepo, { id: userId, tenantId }, (...locale) =>
        provider.sendEmailVerificationOtp(tenantId, email, otp, ...locale)
      ),
    // The error is NOT passed through: a relay that rejects by quoting the body puts THIS otp
    // into it, even re-encoded, and `describeChannelStatus` publishes nothing the channel wrote.
    // The event carries no user id and no address either.
    (err) => logDelivery(logger, 'email_verification_otp', err)
  )
  return 'handed'
}

/**
 * Sends a code to the account of the address when it exists in the tenant and is still unverified.
 * Answers `undefined` for every other address, which is not told apart from a send to the caller.
 */
export async function sendToUnverified(
  deps: VerificationSenderDeps,
  tenantId: string,
  email: string
): Promise<VerificationSendOutcome | undefined> {
  const user = tenantScoped(await pinned(deps.userRepo.findByEmail({ email, tenantId })), tenantId)
  if (!user || user.emailVerified) return undefined
  return await pinned(sendVerificationCode(deps, tenantId, email, user.id))
}
