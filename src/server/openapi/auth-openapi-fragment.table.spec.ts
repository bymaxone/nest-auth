/**
 * @fileoverview Pins the four security scheme names.
 *
 * Renaming a scheme is a break a generated client feels. The table is declared `as const`, and Stryker's instrumenter skips every expression under an
 * `as` cast, so the mutation gate generates no mutants for its values; this spec is what holds them.
 * It states the whole value, so a changed, dropped or added entry appears as a diff here and goes
 * through review.
 *
 * @layer Test
 */

import { AUTH_SECURITY_SCHEMES } from './auth-openapi-fragment'

/** The reviewed value. Edit it and `AUTH_SECURITY_SCHEMES` together, in one change. */
const EXPECTED_SECURITY_SCHEMES = {
  accessCookie: 'bymaxAuthAccessCookie',
  accessBearer: 'bymaxAuthAccessBearer',
  refreshCookie: 'bymaxAuthRefreshCookie',
  platformBearer: 'bymaxPlatformAccessBearer',
  platformAccessCookie: 'bymaxPlatformAccessCookie',
  platformRefreshCookie: 'bymaxPlatformRefreshCookie'
}

describe('auth-openapi-fragment.table', () => {
  it('keeps every value of AUTH_SECURITY_SCHEMES', () => {
    expect(AUTH_SECURITY_SCHEMES).toStrictEqual(EXPECTED_SECURITY_SCHEMES)
  })
})
