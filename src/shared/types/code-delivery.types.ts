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
  /** Seconds until this address may request another code; `0` when no cooldown is running. */
  readonly resendAvailableInSeconds: number
}
