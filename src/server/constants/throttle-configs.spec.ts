/**
 * @fileoverview Pins every per-route rate limit of `AUTH_THROTTLE_CONFIGS`, as one object, so a
 * changed, dropped or added limit shows up as a diff in this file.
 *
 * The limits are the library's own brute-force budget per route and both backends enforce them; the conformance spec only compares the routes the contract names. The table is declared `as const`, and Stryker's instrumenter skips every expression under an
 * `as` cast, so the mutation gate generates no mutants for its values; this spec is what holds them.
 * It states the whole value, so a changed, dropped or added entry appears as a diff here and goes
 * through review.
 *
 * @layer Test
 */

import { AUTH_THROTTLE_CONFIGS } from './throttle-configs'

/** The reviewed value. Edit it and `AUTH_THROTTLE_CONFIGS` together, in one change. */
const EXPECTED_THROTTLE_CONFIGS = {
  login: { default: { limit: 5, ttl: 60000 } },
  register: { default: { limit: 10, ttl: 3600000 } },
  refresh: { default: { limit: 10, ttl: 60000 } },
  logout: { default: { limit: 20, ttl: 60000 } },
  wsTicket: { default: { limit: 20, ttl: 60000 } },
  forgotPassword: { default: { limit: 3, ttl: 300000 } },
  resetPassword: { default: { limit: 3, ttl: 300000 } },
  changePassword: { default: { limit: 5, ttl: 60000 } },
  setPassword: { default: { limit: 5, ttl: 60000 } },
  verifyOtp: { default: { limit: 3, ttl: 300000 } },
  mfaSetup: { default: { limit: 5, ttl: 60000 } },
  mfaVerifyEnable: { default: { limit: 5, ttl: 60000 } },
  mfaChallenge: { default: { limit: 5, ttl: 60000 } },
  mfaDisable: { default: { limit: 3, ttl: 300000 } },
  platformLogin: { default: { limit: 5, ttl: 60000 } },
  verifyEmail: { default: { limit: 5, ttl: 60000 } },
  resendVerification: { default: { limit: 3, ttl: 300000 } },
  resendPasswordOtp: { default: { limit: 3, ttl: 300000 } },
  invitationCreate: { default: { limit: 10, ttl: 3600000 } },
  invitationAccept: { default: { limit: 5, ttl: 60000 } },
  invitationRevoke: { default: { limit: 10, ttl: 3600000 } },
  emailChangeRequest: { default: { limit: 3, ttl: 300000 } },
  accountDeletionCancel: { default: { limit: 5, ttl: 60000 } },
  accountDeletionStatus: { default: { limit: 30, ttl: 60000 } },
  emailChangePending: { default: { limit: 30, ttl: 60000 } },
  emailChangeCancel: { default: { limit: 10, ttl: 60000 } },
  profileUpdate: { default: { limit: 10, ttl: 60000 } },
  emailChangeConfirm: { default: { limit: 5, ttl: 60000 } },
  accountDeletion: { default: { limit: 3, ttl: 300000 } },
  capabilities: { default: { limit: 60, ttl: 60000 } },
  tenantProbe: { default: { limit: 20, ttl: 60000 } },
  listSessions: { default: { limit: 30, ttl: 60000 } },
  revokeSession: { default: { limit: 10, ttl: 60000 } },
  revokeAllSessions: { default: { limit: 5, ttl: 60000 } },
  oauthInitiate: { default: { limit: 10, ttl: 60000 } },
  oauthCallback: { default: { limit: 10, ttl: 60000 } },
  oauthHandoff: { default: { limit: 10, ttl: 60000 } },
  oauthIdToken: { default: { limit: 5, ttl: 60000 } },
  oauthIdTokenNonce: { default: { limit: 10, ttl: 60000 } },
  workspaceList: { default: { limit: 30, ttl: 60000 } },
  workspaceAccess: { default: { limit: 60, ttl: 60000 } },
  workspaceSwitch: { default: { limit: 20, ttl: 60000 } },
  workspaceMembers: { default: { limit: 30, ttl: 60000 } },
  workspaceAudit: { default: { limit: 30, ttl: 60000 } },
  workspaceCreate: { default: { limit: 10, ttl: 3600000 } },
  workspaceRename: { default: { limit: 20, ttl: 60000 } },
  workspaceScheduleDeletion: { default: { limit: 5, ttl: 300000 } },
  workspaceRestore: { default: { limit: 5, ttl: 300000 } },
  workspaceChangeRole: { default: { limit: 20, ttl: 60000 } },
  workspaceRemoveMember: { default: { limit: 20, ttl: 60000 } },
  workspaceLeave: { default: { limit: 10, ttl: 60000 } },
  workspaceTransferOwnership: { default: { limit: 3, ttl: 300000 } },
  workspaceInvite: { default: { limit: 30, ttl: 3600000 } },
  workspaceInvitations: { default: { limit: 30, ttl: 60000 } },
  workspaceInvitationResend: { default: { limit: 10, ttl: 300000 } },
  workspaceInvitationRevoke: { default: { limit: 20, ttl: 60000 } },
  workspaceInvitationPreview: { default: { limit: 20, ttl: 60000 } },
  workspaceInvitationAccept: { default: { limit: 10, ttl: 60000 } },
  workspaceInvitationAcceptSignup: { default: { limit: 5, ttl: 60000 } }
}

describe('throttle-configs', () => {
  it('keeps every value of AUTH_THROTTLE_CONFIGS', () => {
    expect(AUTH_THROTTLE_CONFIGS).toStrictEqual(EXPECTED_THROTTLE_CONFIGS)
  })
})
