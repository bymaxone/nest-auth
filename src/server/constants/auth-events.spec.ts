/**
 * @fileoverview The closed vocabulary of the authentication event log.
 *
 * @layer Test
 */

import type { SessionRevocationReason } from '../interfaces/auth-hooks.interface'
import {
  AUTH_EVENT_TYPES,
  AUTH_EVENT_VIAS,
  AUTH_EVENT_VOCABULARY,
  AUTH_EVENTS_DEFAULT_MAX_WINDOW_MS
} from './auth-events'

/** Every member of the union as a key, so a member added to it fails to compile here. */
const REVOCATION_REASONS: Record<SessionRevocationReason, true> = {
  logout: true,
  session_revoked: true,
  other_sessions_revoked: true,
  all_sessions_revoked: true,
  account_unavailable: true,
  password_changed: true,
  password_reset: true,
  mfa_enabled: true,
  mfa_disabled: true,
  session_evicted: true,
  refresh_reuse: true,
  account_deleted: true
}

describe('AUTH_EVENT_VOCABULARY', () => {
  // Scenario: the log promises these eighteen types. Expected: the list is exactly them, in table order.
  it('lists the eighteen event types', () => {
    expect([...AUTH_EVENT_TYPES]).toEqual([
      'login',
      'login_failed',
      'logout',
      'register',
      'lockout',
      'refresh_token_reuse',
      'mfa_challenge_failed',
      'mfa_enabled',
      'mfa_disabled',
      'mfa_reset',
      'password_changed',
      'password_reset',
      'email_verified',
      'email_changed',
      'sessions_revoked',
      'oauth_login',
      'account_deleted',
      'account_deletion_scheduled',
      'account_deletion_cancelled',
      'unlock'
    ])
  })

  // Scenario: a session revocation is recorded with its reason. Expected: the reasons are the hook's, no more, no fewer.
  it('carries every SessionRevocationReason for sessions_revoked and nothing else', () => {
    expect([...AUTH_EVENT_VOCABULARY.sessions_revoked].sort()).toEqual(
      Object.keys(REVOCATION_REASONS).sort()
    )
  })

  // Scenario: onLoginFailed reports four reasons. Expected: login_failed carries those four.
  it('carries the four onLoginFailed reasons for login_failed', () => {
    expect([...AUTH_EVENT_VOCABULARY.login_failed]).toEqual([
      'invalid_credentials',
      'account_blocked',
      'email_not_verified',
      'locked_out'
    ])
  })

  // Scenario: only two types have reasons. Expected: every other type has an empty list.
  it('gives a reason only to login_failed and sessions_revoked', () => {
    const withReasons = Object.entries(AUTH_EVENT_VOCABULARY)
      .filter(([, reasons]) => reasons.length > 0)
      .map(([type]) => type)
    expect(withReasons).toEqual(['login_failed', 'sessions_revoked'])
  })

  // Scenario: a duplicated name would make a filter ambiguous. Expected: no list repeats a value.
  it('repeats no type, reason or via', () => {
    expect(new Set(AUTH_EVENT_TYPES).size).toBe(AUTH_EVENT_TYPES.length)
    expect(new Set(AUTH_EVENT_VIAS).size).toBe(AUTH_EVENT_VIAS.length)
    for (const reasons of Object.values(AUTH_EVENT_VOCABULARY)) {
      expect(new Set(reasons).size).toBe(reasons.length)
    }
  })

  it('names how an account is authenticated', () => {
    expect([...AUTH_EVENT_VIAS]).toEqual([
      'password',
      'oauth',
      'mfa',
      'invitation',
      'id_token',
      'admin'
    ])
  })

  it('bounds a window to 31 days by default', () => {
    expect(AUTH_EVENTS_DEFAULT_MAX_WINDOW_MS).toBe(31 * 24 * 60 * 60 * 1000)
  })
})
