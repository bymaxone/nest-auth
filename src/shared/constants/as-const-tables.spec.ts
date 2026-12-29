/**
 * Unit tests for the whole value of the shared constants a consumer reads by name.
 *
 * Layer: unit.
 * Goal: a cookie name, a cookie path and a route are a wire contract, so each is pinned against its
 * literal and a changed character fails here.
 * Mocks: none.
 */
import {
  AUTH_ACCESS_COOKIE_NAME,
  AUTH_HAS_SESSION_COOKIE_NAME,
  AUTH_REFRESH_COOKIE_NAME,
  AUTH_REFRESH_COOKIE_PATH
} from './cookie-defaults'
import { AUTH_ACCOUNT_ROUTES, buildAuthRefreshSkipSuffixes } from './routes'

describe('the cookie constants', () => {
  it('name the three cookies and the path of the refresh cookie', () => {
    expect([
      AUTH_ACCESS_COOKIE_NAME,
      AUTH_REFRESH_COOKIE_NAME,
      AUTH_HAS_SESSION_COOKIE_NAME,
      AUTH_REFRESH_COOKIE_PATH
    ]).toStrictEqual(['access_token', 'refresh_token', 'has_session', '/auth'])
  })
})

describe('AUTH_ACCOUNT_ROUTES', () => {
  it('holds the three account routes', () => {
    expect(AUTH_ACCOUNT_ROUTES).toStrictEqual({
      delete: 'account/delete',
      cancelDeletion: 'account/delete/cancel',
      status: 'account/deletion'
    })
  })
})

describe('buildAuthRefreshSkipSuffixes', () => {
  it('lists every controller path and both proxy paths under the default prefix, in order', () => {
    expect(buildAuthRefreshSkipSuffixes()).toStrictEqual([
      '/auth/register',
      '/auth/login',
      '/auth/refresh',
      '/auth/logout',
      '/auth/verify-email',
      '/auth/resend-verification',
      '/auth/password/forgot-password',
      '/auth/password/reset-password',
      '/auth/password/verify-otp',
      '/auth/password/resend-otp',
      '/auth/mfa/challenge',
      '/auth/invitations/accept',
      '/auth/oauth/handoff',
      '/auth/email/change/confirm',
      '/auth/account/delete/cancel',
      '/auth/platform/login',
      '/auth/platform/refresh',
      '/auth/platform/logout',
      '/auth/platform/me',
      '/auth/platform/sessions',
      '/auth/platform/ws-ticket',
      '/auth/platform/mfa/challenge',
      '/auth/platform/mfa/setup',
      '/auth/platform/mfa/verify-enable',
      '/auth/platform/mfa/disable',
      '/auth/platform/mfa/recovery-codes',
      '/api/auth/client-refresh',
      '/api/auth/silent-refresh'
    ])
  })

  it('prefixes the controller paths with a normalised custom prefix and leaves the proxy paths bare', () => {
    expect(buildAuthRefreshSkipSuffixes('/api/v1/auth/')).toStrictEqual([
      '/api/v1/auth/register',
      '/api/v1/auth/login',
      '/api/v1/auth/refresh',
      '/api/v1/auth/logout',
      '/api/v1/auth/verify-email',
      '/api/v1/auth/resend-verification',
      '/api/v1/auth/password/forgot-password',
      '/api/v1/auth/password/reset-password',
      '/api/v1/auth/password/verify-otp',
      '/api/v1/auth/password/resend-otp',
      '/api/v1/auth/mfa/challenge',
      '/api/v1/auth/invitations/accept',
      '/api/v1/auth/oauth/handoff',
      '/api/v1/auth/email/change/confirm',
      '/api/v1/auth/account/delete/cancel',
      '/api/v1/auth/platform/login',
      '/api/v1/auth/platform/refresh',
      '/api/v1/auth/platform/logout',
      '/api/v1/auth/platform/me',
      '/api/v1/auth/platform/sessions',
      '/api/v1/auth/platform/ws-ticket',
      '/api/v1/auth/platform/mfa/challenge',
      '/api/v1/auth/platform/mfa/setup',
      '/api/v1/auth/platform/mfa/verify-enable',
      '/api/v1/auth/platform/mfa/disable',
      '/api/v1/auth/platform/mfa/recovery-codes',
      '/api/auth/client-refresh',
      '/api/auth/silent-refresh'
    ])
  })
})
