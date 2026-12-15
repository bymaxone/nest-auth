/**
 * @fileoverview What `POST /password/verify-otp` answers.
 *
 * @layer Interface
 */

/** What `verify-otp` answers: the single-use token and how long it stays valid. */
export interface VerifiedOtp {
  /** The raw 64-char hex token to forward to `reset-password`. */
  readonly verifiedToken: string
  /** Seconds the token stays valid, the TTL it is stored under. */
  readonly expiresInSeconds: number
}
