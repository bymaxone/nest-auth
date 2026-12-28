/**
 * @fileoverview The shapes the account directory returns: rows, details and the configuration report.
 *
 * None of them has a field that holds a credential, a session hash or a refresh token.
 *
 * @layer Admin
 */

/** One account as the directory lists it. */
export interface AdminUserSummary {
  id: string
  tenantId: string
  /** The address in full: the account being administered is identified by it. Do not log it. */
  email: string
  name: string
  role: string
  status: string
  /** The status is one of the configured `blockedStatuses`, compared case-insensitively. */
  isBlocked: boolean
  emailVerified: boolean
  mfaEnabled: boolean
  oauthProvider: string | null
  /** ISO 8601, or `null` when the account never signed in. */
  lastLoginAt: string | null
  /** ISO 8601. */
  createdAt: string
  /** Whether the sign-in lockout counter currently refuses the account, and for how long. */
  lockout: { isLocked: boolean; retryAfterSeconds: number }
}

/** One live session of an account, without anything that can be replayed. */
export interface AdminSessionView {
  /** The short display id of the session. Never the hash. */
  id: string
  device: string
  /** The address with its last group replaced, such as `203.0.113.x`. */
  ipMasked: string
  /** ISO 8601. */
  createdAt: string
  /** ISO 8601. */
  lastActivityAt: string
}

/** One workspace an account is an active member of. */
export interface AdminMembershipView {
  workspaceId: string
  workspaceName: string
  role: string
  status: string
}

/** One workspace an account alone owns. */
export interface AdminOwnedWorkspaceView {
  id: string
  name: string
  status: string
}

/** One account with its sessions and workspaces. */
export interface AdminUserDetail extends AdminUserSummary {
  /** `null` when `sessions.enabled` is false. */
  sessions: AdminSessionView[] | null
  /** `null` when workspaces are disabled. Up to 100 active memberships, read from the account's first 500 memberships. */
  memberships: AdminMembershipView[] | null
  /** The workspaces the account alone owns, which block its deletion. `null` when workspaces are disabled. */
  soleOwnedWorkspaces: AdminOwnedWorkspaceView[] | null
}

/**
 * The input that names one session to end: exactly one of the two keys. A call with neither, or with both,
 * does not compile; the value of the key is not typed, so a controller that forwards an untyped body still
 * compiles, and a value that is not a lowercase hex string answers `auth.validation` at run time.
 */
export type SessionRevocationInput =
  { sessionHash: unknown; sessionId?: never } | { sessionId: unknown; sessionHash?: never }

/** What `requireEmailReverification` can be asked for besides marking the address unverified. */
export interface RequireReverificationOptions {
  /** Hand the account a new verification code once the address is marked unverified. */
  send?: boolean
}

/** The account after `requireEmailReverification`. */
export type ReverificationResult = AdminUserSummary & {
  /** The access tokens of the account were ended, which happens when `emailVerification.required` is on. */
  accessChanged: boolean
  /** Present only when a send was asked for; true only when the code was stored and its send started, not that the provider took it. */
  sent?: boolean
}

/** One page of {@link AdminUserSummary}. */
export interface AdminUserPage {
  items: AdminUserSummary[]
  nextCursor: string | null
}

/** What `describeConfig` reports, so a dashboard shows only what the deployment can do. */
export interface AdminAccountConfig {
  isDirectoryConfigured: boolean
  isSessionsEnabled: boolean
  isWorkspacesEnabled: boolean
  isAccountDeletionConfigured: boolean
  maxPageSize: number
  defaultPageSize: number
  statuses: { active: string; suspended: string }
  roles: string[]
}
