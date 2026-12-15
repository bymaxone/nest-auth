/**
 * @fileoverview What a deployment of the server offers, as a client may read it before it renders.
 *
 * The server keeps the authority: this value is a rendering hint, and a request the server
 * refuses is refused whatever the value said.
 *
 * @layer Types
 */

/** One workspace-related block of {@link AuthCapabilities}. */
export interface AuthWorkspaceCapabilities {
  /** Whether the workspace routes are mounted. */
  enabled: boolean
  /** Whether the workspace invitation routes are mounted. */
  invitations: boolean
  /** Role names, the owner first; `null` while workspaces are off. */
  roles: string[] | null
  /** The role the creator of a workspace holds; `null` while workspaces are off. */
  ownerRole: string | null
  /** Days a deleted workspace can be restored; `null` while workspaces are off. */
  deletionGraceDays: number | null
}

/**
 * The public description of a server's configuration.
 *
 * Built field by field from named options, so a secret cannot reach it by being added to the
 * options. Identical for every caller and for the lifetime of the process.
 */
export interface AuthCapabilities {
  /** Bumped when a field is removed or changes meaning. Adding a field does not bump it. */
  schemaVersion: 1
  /** The SHA-256 hex digest of the canonical JSON of every other field; the value of the `ETag`. */
  etag: string
  /** How the server hands tokens to a dashboard sign-in. */
  tokenDelivery: 'cookie' | 'bearer' | 'both'
  /** Who may create an account on their own. */
  registration: { mode: 'open' | 'invitation-only' }
  /** The verification code of a new account. */
  emailVerification: {
    required: boolean
    otpLength: 6
    otpTtlSeconds: number
    resendCooldownSeconds: number
  }
  /** The password policy a form may state. */
  password: { minLength: number; maxLength: 128 }
  /** Password reset: whether it is mounted, and by link or by code. */
  passwordReset: {
    enabled: boolean
    method: 'token' | 'otp'
    otpLength: number | null
    ttlSeconds: number
    resendCooldownSeconds: number
  }
  /** Whether a signed-in caller can change their password. */
  passwordChange: { enabled: boolean }
  /** Second factor: whether it is mounted, and how many recovery codes it issues. */
  mfa: { enabled: boolean; recoveryCodeCount: number | null }
  /** Whether the session routes are mounted. */
  sessions: { enabled: boolean }
  /** Whether an account can change its address. */
  emailChange: { enabled: boolean }
  /** Whether an account can delete itself. */
  accountDeletion: { enabled: boolean }
  /** The social sign-in flows on offer. */
  oauth: {
    /** Providers with a browser redirect flow (`GET oauth/:provider`). */
    redirectProviders: 'google'[]
    /** Providers accepting a native ID token (`POST oauth/:provider/token`). */
    idTokenProviders: ('google' | 'apple')[]
  }
  /** Whether the invitation routes are mounted. */
  invitations: { enabled: boolean }
  /** Workspaces. */
  workspaces: AuthWorkspaceCapabilities
  /** Whether the profile routes are mounted. */
  profile: { enabled: boolean }
  /** Whether the preference routes are mounted. */
  preferences: { enabled: boolean }
  /** Whether service API keys are configured. */
  apiKeys: { enabled: boolean }
  /** The platform console plane. */
  platform: {
    enabled: boolean
    mfa: 'optional' | 'required' | null
    tokenDelivery: 'bearer' | 'cookie' | null
  }
  /** The prefix the library's routes are mounted under. */
  routePrefix: string
}
