/**
 * @fileoverview Pins the closed vocabularies of the metrics tally.
 *
 * A name added to or dropped from a closed list changes what a host dashboard can chart. The table is declared `as const`, and Stryker's instrumenter skips every expression under an
 * `as` cast, so the mutation gate generates no mutants for its values; this spec is what holds them.
 * It states the whole value, so a changed, dropped or added entry appears as a diff here and goes
 * through review.
 *
 * @layer Test
 */

import { AUTH_PLANES, LOGIN_OUTCOMES, REFRESH_OUTCOMES, MFA_OUTCOMES } from './auth-metrics-tally'

/** The reviewed value. Edit it and `AUTH_PLANES` together, in one change. */
const EXPECTED_AUTH_PLANES = ['dashboard', 'platform']

/** The reviewed value. Edit it and `LOGIN_OUTCOMES` together, in one change. */
const EXPECTED_LOGIN_OUTCOMES = [
  'success',
  'invalid_credentials',
  'locked',
  'mfa_required',
  'blocked'
]

/** The reviewed value. Edit it and `REFRESH_OUTCOMES` together, in one change. */
const EXPECTED_REFRESH_OUTCOMES = ['rotated', 'reuse_detected', 'expired', 'invalid']

/** The reviewed value. Edit it and `MFA_OUTCOMES` together, in one change. */
const EXPECTED_MFA_OUTCOMES = ['success', 'invalid', 'locked']

describe('auth-metrics-tally.table', () => {
  it('keeps every value of AUTH_PLANES', () => {
    expect(AUTH_PLANES).toStrictEqual(EXPECTED_AUTH_PLANES)
  })

  it('keeps every value of LOGIN_OUTCOMES', () => {
    expect(LOGIN_OUTCOMES).toStrictEqual(EXPECTED_LOGIN_OUTCOMES)
  })

  it('keeps every value of REFRESH_OUTCOMES', () => {
    expect(REFRESH_OUTCOMES).toStrictEqual(EXPECTED_REFRESH_OUTCOMES)
  })

  it('keeps every value of MFA_OUTCOMES', () => {
    expect(MFA_OUTCOMES).toStrictEqual(EXPECTED_MFA_OUTCOMES)
  })
})
