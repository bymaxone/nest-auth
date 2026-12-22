/**
 * @fileoverview The send of an account's verification code, as the main entry binds it.
 *
 * @layer Admin
 */

/** The tenant and the address a send names; the address is normalised by the send itself. */
export interface VerificationSendRef {
  tenantId: string
  email: string
}

/** Sends a verification code under the cooldown of the account's own resend request. */
export interface VerificationSend {
  /**
   * Answers whether a message was handed to the email provider. `false` for a cooldown already taken, an
   * account that is gone or already verified, no provider configured and a code that could not be stored.
   */
  resend(ref: VerificationSendRef): Promise<boolean>
}

/**
 * Injection token of {@link VerificationSend}. It is the registered symbol the main entry binds, because
 * this subpath reaches the main entry only through its package name.
 */
export const BYMAX_AUTH_VERIFICATION_SEND = Symbol.for('@bymax-one/nest-auth:verification-send')
