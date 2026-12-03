/**
 * @fileoverview Pins the name, lifetime and SameSite of the two short-lived cookies of the OAuth
 * flow.
 *
 * A cookie the browser sends back by name is a name both sides agree on; a lifetime or SameSite
 * that moves changes every deployment. The names and the SameSite values are declared `as const`,
 * and Stryker's instrumenter skips every expression under an `as` cast, so the mutation gate
 * generates no mutants for them; this spec is what holds them. The lifetimes are plain numbers and
 * do have mutants; this spec states them too, so the whole table is one value.
 * It states the whole value, so a changed, dropped or added entry appears as a diff here and goes
 * through review.
 *
 * @layer Test
 */

import { MFA_TEMP_COOKIE_NAME, MFA_TEMP_COOKIE_MAX_AGE_SECONDS } from './mfa-temp-cookie'
import {
  OAUTH_STATE_COOKIE_NAME,
  OAUTH_STATE_COOKIE_SAME_SITE,
  OAUTH_STATE_COOKIE_MAX_AGE_SECONDS
} from './oauth-state-cookie'

describe('cookie-constants', () => {
  it('keeps every value of the table', () => {
    expect({
      MFA_TEMP_COOKIE_NAME,
      MFA_TEMP_COOKIE_MAX_AGE_SECONDS,
      OAUTH_STATE_COOKIE_NAME,
      OAUTH_STATE_COOKIE_SAME_SITE,
      OAUTH_STATE_COOKIE_MAX_AGE_SECONDS
    }).toStrictEqual({
      MFA_TEMP_COOKIE_NAME: 'mfa_temp_token',
      MFA_TEMP_COOKIE_MAX_AGE_SECONDS: 300,
      OAUTH_STATE_COOKIE_NAME: 'oauth_state',
      OAUTH_STATE_COOKIE_SAME_SITE: 'lax',
      OAUTH_STATE_COOKIE_MAX_AGE_SECONDS: 600
    })
  })
})
