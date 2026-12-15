/**
 * @fileoverview The contract every route that mails a short-lived code answers with, shared by the
 * server, the client and a host that reads it.
 *
 * @layer Types
 */

/** The two flows that mail a short-lived code and hold a resend cooldown. */
export type CodeDeliveryFlow = 'email_verification' | 'password_reset'

/**
 * What a screen that asks for a mailed code needs to know. Both numbers come from configuration
 * and from a counter keyed by the submitted address, never from whether an account exists, so
 * neither says that a message was sent.
 */
export interface CodeDelivery {
  /** Lifetime, in seconds, of a code or token issued now. Identical for every address. */
  readonly expiresInSeconds: number
  /**
   * The cooldown between two requests for a code, in seconds. The same in every answer of
   * `resend-verification`, `forgot-password` and `resend-otp`: the time left on a running cooldown
   * is enforced and not reported.
   */
  readonly resendAvailableInSeconds: number
}
