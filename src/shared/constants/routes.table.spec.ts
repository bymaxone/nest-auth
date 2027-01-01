/**
 * @fileoverview Pins every route table, group by group.
 *
 * The paths are what the server mounts and the client calls; a path that moves on one side is a 404 no unit test of either side sees. The table is declared `as const`, and Stryker's instrumenter skips every expression under an
 * `as` cast, so the mutation gate generates no mutants for its values; this spec is what holds them.
 * It states the whole value, so a changed, dropped or added entry appears as a diff here and goes
 * through review.
 *
 * @layer Test
 */

import {
  AUTH_DASHBOARD_ROUTES,
  AUTH_MFA_ROUTES,
  AUTH_PASSWORD_ROUTES,
  AUTH_PLATFORM_ROUTES,
  AUTH_PLATFORM_MFA_ROUTES,
  AUTH_SESSION_ROUTES,
  AUTH_EMAIL_CHANGE_ROUTES,
  AUTH_INVITATION_ROUTES,
  AUTH_OAUTH_ROUTES,
  AUTH_WORKSPACE_ROUTES,
  AUTH_ROUTES,
  AUTH_PROXY_ROUTES
} from './routes'

/** The reviewed value. Edit it and `AUTH_DASHBOARD_ROUTES` together, in one change. */
const EXPECTED_DASHBOARD_ROUTES = {
  register: 'register',
  login: 'login',
  logout: 'logout',
  refresh: 'refresh',
  me: 'me',
  wsTicket: 'ws-ticket',
  verifyEmail: 'verify-email',
  resendVerification: 'resend-verification',
  capabilities: 'capabilities',
  tenantProbe: 'tenants/probe'
}

/** The reviewed value. Edit it and `AUTH_MFA_ROUTES` together, in one change. */
const EXPECTED_MFA_ROUTES = {
  setup: 'mfa/setup',
  verifyEnable: 'mfa/verify-enable',
  challenge: 'mfa/challenge',
  disable: 'mfa/disable',
  recoveryCodes: 'mfa/recovery-codes'
}

/** The reviewed value. Edit it and `AUTH_PASSWORD_ROUTES` together, in one change. */
const EXPECTED_PASSWORD_ROUTES = {
  forgotPassword: 'password/forgot-password',
  resetPassword: 'password/reset-password',
  changePassword: 'password/change',
  setPassword: 'password/set',
  verifyOtp: 'password/verify-otp',
  resendOtp: 'password/resend-otp'
}

/** The reviewed value. Edit it and `AUTH_PLATFORM_ROUTES` together, in one change. */
const EXPECTED_PLATFORM_ROUTES = {
  login: 'platform/login',
  mfaChallenge: 'platform/mfa/challenge',
  me: 'platform/me',
  wsTicket: 'platform/ws-ticket',
  logout: 'platform/logout',
  refresh: 'platform/refresh',
  revokeAllSessions: 'platform/sessions'
}

/** The reviewed value. Edit it and `AUTH_PLATFORM_MFA_ROUTES` together, in one change. */
const EXPECTED_PLATFORM_MFA_ROUTES = {
  setup: 'platform/mfa/setup',
  verifyEnable: 'platform/mfa/verify-enable',
  disable: 'platform/mfa/disable',
  recoveryCodes: 'platform/mfa/recovery-codes'
}

/** The reviewed value. Edit it and `AUTH_SESSION_ROUTES` together, in one change. */
const EXPECTED_SESSION_ROUTES = {
  list: 'sessions',
  revokeAll: 'sessions/revoke-all',
  revokeOne: 'sessions/:id'
}

/** The reviewed value. Edit it and `AUTH_EMAIL_CHANGE_ROUTES` together, in one change. */
const EXPECTED_EMAIL_CHANGE_ROUTES = {
  request: 'email/change',
  confirm: 'email/change/confirm',
  pending: 'email/change',
  cancel: 'email/change',
  resend: 'email/change/resend'
}

/** The reviewed value. Edit it and `AUTH_INVITATION_ROUTES` together, in one change. */
const EXPECTED_INVITATION_ROUTES = {
  create: 'invitations',
  accept: 'invitations/accept',
  revoke: 'invitations/revoke'
}

/** The reviewed value. Edit it and `AUTH_OAUTH_ROUTES` together, in one change. */
const EXPECTED_OAUTH_ROUTES = {
  handoff: 'oauth/handoff',
  initiate: 'oauth/:provider',
  callback: 'oauth/:provider/callback',
  token: 'oauth/:provider/token',
  nonce: 'oauth/:provider/nonce'
}

/** The reviewed value. Edit it and `AUTH_WORKSPACE_ROUTES` together, in one change. */
const EXPECTED_WORKSPACE_ROUTES = {
  list: 'workspaces',
  access: 'workspaces/:workspaceId/access',
  switch: 'workspaces/:workspaceId/switch',
  members: 'workspaces/:workspaceId/members',
  audit: 'workspaces/:workspaceId/audit',
  rename: 'workspaces/:workspaceId',
  scheduleDeletion: 'workspaces/:workspaceId/schedule-deletion',
  restore: 'workspaces/:workspaceId/restore',
  member: 'workspaces/:workspaceId/members/:userId',
  leave: 'workspaces/:workspaceId/leave',
  transferOwnership: 'workspaces/:workspaceId/transfer-ownership',
  invitations: 'workspaces/:workspaceId/invitations',
  resendInvitation: 'workspaces/:workspaceId/invitations/resend',
  revokeInvitation: 'workspaces/:workspaceId/invitations/revoke',
  previewInvitation: 'workspaces/invitations/preview',
  acceptInvitation: 'workspaces/invitations/accept',
  acceptInvitationSignup: 'workspaces/invitations/accept-signup'
}

/** The reviewed value. Edit it and `AUTH_ROUTES` together, in one change. */
const EXPECTED_ROUTES = {
  dashboard: {
    register: 'register',
    login: 'login',
    logout: 'logout',
    refresh: 'refresh',
    me: 'me',
    wsTicket: 'ws-ticket',
    verifyEmail: 'verify-email',
    resendVerification: 'resend-verification',
    capabilities: 'capabilities',
    tenantProbe: 'tenants/probe'
  },
  mfa: {
    setup: 'mfa/setup',
    verifyEnable: 'mfa/verify-enable',
    challenge: 'mfa/challenge',
    disable: 'mfa/disable',
    recoveryCodes: 'mfa/recovery-codes'
  },
  password: {
    forgotPassword: 'password/forgot-password',
    resetPassword: 'password/reset-password',
    changePassword: 'password/change',
    setPassword: 'password/set',
    verifyOtp: 'password/verify-otp',
    resendOtp: 'password/resend-otp'
  },
  platform: {
    login: 'platform/login',
    mfaChallenge: 'platform/mfa/challenge',
    me: 'platform/me',
    wsTicket: 'platform/ws-ticket',
    logout: 'platform/logout',
    refresh: 'platform/refresh',
    revokeAllSessions: 'platform/sessions'
  },
  platformMfa: {
    setup: 'platform/mfa/setup',
    verifyEnable: 'platform/mfa/verify-enable',
    disable: 'platform/mfa/disable',
    recoveryCodes: 'platform/mfa/recovery-codes'
  },
  sessions: { list: 'sessions', revokeAll: 'sessions/revoke-all', revokeOne: 'sessions/:id' },
  invitations: {
    create: 'invitations',
    accept: 'invitations/accept',
    revoke: 'invitations/revoke'
  },
  emailChange: {
    request: 'email/change',
    confirm: 'email/change/confirm',
    pending: 'email/change',
    cancel: 'email/change',
    resend: 'email/change/resend'
  },
  account: {
    delete: 'account/delete',
    cancelDeletion: 'account/delete/cancel',
    status: 'account/deletion'
  },
  oauth: {
    handoff: 'oauth/handoff',
    initiate: 'oauth/:provider',
    callback: 'oauth/:provider/callback',
    token: 'oauth/:provider/token',
    nonce: 'oauth/:provider/nonce'
  },
  workspaces: {
    list: 'workspaces',
    access: 'workspaces/:workspaceId/access',
    switch: 'workspaces/:workspaceId/switch',
    members: 'workspaces/:workspaceId/members',
    audit: 'workspaces/:workspaceId/audit',
    rename: 'workspaces/:workspaceId',
    scheduleDeletion: 'workspaces/:workspaceId/schedule-deletion',
    restore: 'workspaces/:workspaceId/restore',
    member: 'workspaces/:workspaceId/members/:userId',
    leave: 'workspaces/:workspaceId/leave',
    transferOwnership: 'workspaces/:workspaceId/transfer-ownership',
    invitations: 'workspaces/:workspaceId/invitations',
    resendInvitation: 'workspaces/:workspaceId/invitations/resend',
    revokeInvitation: 'workspaces/:workspaceId/invitations/revoke',
    previewInvitation: 'workspaces/invitations/preview',
    acceptInvitation: 'workspaces/invitations/accept',
    acceptInvitationSignup: 'workspaces/invitations/accept-signup'
  }
}

/** The reviewed value. Edit it and `AUTH_PROXY_ROUTES` together, in one change. */
const EXPECTED_PROXY_ROUTES = {
  clientRefresh: '/api/auth/client-refresh',
  silentRefresh: '/api/auth/silent-refresh',
  logout: '/api/auth/logout'
}

describe('routes.table', () => {
  it('keeps every value of AUTH_DASHBOARD_ROUTES', () => {
    expect(AUTH_DASHBOARD_ROUTES).toStrictEqual(EXPECTED_DASHBOARD_ROUTES)
  })

  it('keeps every value of AUTH_MFA_ROUTES', () => {
    expect(AUTH_MFA_ROUTES).toStrictEqual(EXPECTED_MFA_ROUTES)
  })

  it('keeps every value of AUTH_PASSWORD_ROUTES', () => {
    expect(AUTH_PASSWORD_ROUTES).toStrictEqual(EXPECTED_PASSWORD_ROUTES)
  })

  it('keeps every value of AUTH_PLATFORM_ROUTES', () => {
    expect(AUTH_PLATFORM_ROUTES).toStrictEqual(EXPECTED_PLATFORM_ROUTES)
  })

  it('keeps every value of AUTH_PLATFORM_MFA_ROUTES', () => {
    expect(AUTH_PLATFORM_MFA_ROUTES).toStrictEqual(EXPECTED_PLATFORM_MFA_ROUTES)
  })

  it('keeps every value of AUTH_SESSION_ROUTES', () => {
    expect(AUTH_SESSION_ROUTES).toStrictEqual(EXPECTED_SESSION_ROUTES)
  })

  it('keeps every value of AUTH_EMAIL_CHANGE_ROUTES', () => {
    expect(AUTH_EMAIL_CHANGE_ROUTES).toStrictEqual(EXPECTED_EMAIL_CHANGE_ROUTES)
  })

  it('keeps every value of AUTH_INVITATION_ROUTES', () => {
    expect(AUTH_INVITATION_ROUTES).toStrictEqual(EXPECTED_INVITATION_ROUTES)
  })

  it('keeps every value of AUTH_OAUTH_ROUTES', () => {
    expect(AUTH_OAUTH_ROUTES).toStrictEqual(EXPECTED_OAUTH_ROUTES)
  })

  it('keeps every value of AUTH_WORKSPACE_ROUTES', () => {
    expect(AUTH_WORKSPACE_ROUTES).toStrictEqual(EXPECTED_WORKSPACE_ROUTES)
  })

  it('keeps every value of AUTH_ROUTES', () => {
    expect(AUTH_ROUTES).toStrictEqual(EXPECTED_ROUTES)
  })

  it('keeps every value of AUTH_PROXY_ROUTES', () => {
    expect(AUTH_PROXY_ROUTES).toStrictEqual(EXPECTED_PROXY_ROUTES)
  })
})
