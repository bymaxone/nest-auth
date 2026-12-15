/**
 * Response and input shapes of the client calls beyond sign-in: sessions, MFA management and the
 * smaller dashboard flows.
 *
 * Layer: client. These mirror what the server answers and are asserted, not validated, like every
 * other body this client reads.
 */

/** A live session as the server lists it. */
export interface SessionClient {
  /** The first 8 characters of `sessionHash`. A display value: it revokes nothing. */
  id: string
  /**
   * The 64-character hex SHA-256 of the session's refresh token: the handle `revoke` takes.
   *
   * It is not a credential. A hash cannot be turned back into the refresh token, and no route
   * accepts it as one.
   */
  sessionHash: string
  /** A readable device description, such as `Chrome on macOS`. */
  device: string
  /** The address the session was established from. */
  ip: string
  /** Whether this is the session that made the request. */
  isCurrent: boolean
  /** When the session was created, in Unix milliseconds. */
  createdAt: number
  /** The last activity on the session, in Unix milliseconds. */
  lastActivityAt: number
}

/** What starting TOTP enrollment returns. Show it once and keep it out of storage. */
export interface MfaSetupClient {
  /** The Base32 secret, for manual entry in an authenticator app. */
  secret: string
  /** The `otpauth://` URI a QR code is drawn from. */
  qrCodeUri: string
  /** The recovery codes, in plain text. */
  recoveryCodes: string[]
}

/** The ticket a WebSocket upgrade presents. */
export interface WsTicketClient {
  /** The single-use ticket. */
  ticket: string
  /** Its lifetime in seconds. */
  expiresIn: number
}

/** What verifying a reset code returns: the proof `resetPassword` takes as `verifiedToken`. */
export interface VerifiedResetToken {
  /** The proof that the code was right. */
  verifiedToken: string
}

/** The input of {@link AuthClient.verifyEmail}. */
export interface VerifyEmailInput {
  /** The address being verified. */
  email: string
  /** The 6-digit code that was mailed to it. */
  otp: string
  /** The tenant, for a deployment that needs one; never added when absent. */
  tenantId?: string
}

/** The input of {@link AuthClient.changePassword}. */
export interface ChangePasswordInput {
  /** The password the account has now. */
  currentPassword: string
  /** The password it should have, 8 to 128 characters. */
  newPassword: string
  /**
   * The refresh token of the current session, under bearer delivery.
   *
   * Sent only when given. Omitted under bearer delivery, the server cannot tell which session to
   * keep, so it ends every one of them, this one included. Cookie delivery needs none.
   */
  refreshToken?: string
}

/** The input of {@link AuthClient.verifyResetOtp}. */
export interface VerifyResetOtpInput {
  /** The address the code was mailed to. */
  email: string
  /** The code. */
  otp: string
  /** The tenant, for a deployment that needs one; never added when absent. */
  tenantId?: string
}

/** What {@link AuthClient.oauthUrl} adds to the URL it builds. */
export interface OAuthUrlOptions {
  /** The tenant the sign-in is for; never added when absent. */
  tenantId?: string
  /** The 64-character token of a workspace invitation the sign-in accepts. */
  workspaceInvitation?: string
}
