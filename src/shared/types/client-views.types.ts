/**
 * @fileoverview The bodies of four account routes, declared for a client that reads them.
 *
 * Each interface mirrors what the server already answers; the server keeps its own declaration
 * because this entry point must stay free of server-side imports.
 *
 * @layer Types
 */

/**
 * One entry of the caller's session list. The fields are those of the server's `SessionInfo`.
 */
export interface SessionClient {
  /** The first 8 characters of `sessionHash`. For display only; it is not accepted as a key. */
  id: string
  /** The full SHA-256 hex hash (64 characters) of the refresh token. The key a revoke names. */
  sessionHash: string
  /** The device, parsed from the User-Agent, for example "Chrome on macOS". */
  device: string
  /** The IP address the session was established from. */
  ip: string
  /** Whether this is the session the request was made with. */
  isCurrent: boolean
  /** Unix time in milliseconds when the session was created. */
  createdAt: number
  /** Unix time in milliseconds of the session's latest activity. */
  lastActivityAt: number
}

/**
 * The body of `POST /mfa/setup`. `recoveryCodes` is shown once, here, and is never returned
 * again.
 */
export interface MfaSetupClient {
  /** The Base32 TOTP secret, for an authenticator app that cannot scan a QR code. */
  secret: string
  /** The `otpauth://` URI an authenticator app reads from a QR code. */
  qrCodeUri: string
  /** The one-time recovery codes. */
  recoveryCodes: string[]
}

/** The body of `POST /ws-ticket`: a single-use ticket that authenticates a WebSocket upgrade. */
export interface WsTicketClient {
  /** The raw ticket. */
  ticket: string
  /** Seconds the ticket stays valid. */
  expiresIn: number
}

/** The body of `POST /password/verify-otp`: the token that `reset-password` then takes. */
export interface VerifiedResetToken {
  /** The proof that the mailed code was accepted. */
  verifiedToken: string
  /** Seconds the token stays valid. */
  expiresInSeconds: number
}
