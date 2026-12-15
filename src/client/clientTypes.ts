/**
 * Input shapes of the client calls beyond sign-in: the smaller dashboard flows. The response bodies
 * of sessions, MFA management and those flows are declared in `./shared`.
 *
 * Layer: client.
 */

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
