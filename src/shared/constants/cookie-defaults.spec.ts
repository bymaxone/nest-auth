/**
 * @fileoverview Pins the default cookie names and the refresh cookie path.
 *
 * The server sets these and the client and the Next.js proxy read them by name; a name that moves on one side only signs everyone out. The table is declared `as const`, and Stryker's instrumenter skips every expression under an
 * `as` cast, so the mutation gate generates no mutants for its values; this spec is what holds them.
 * It states the whole value, so a changed, dropped or added entry appears as a diff here and goes
 * through review.
 *
 * @layer Test
 */

import {
  AUTH_ACCESS_COOKIE_NAME,
  AUTH_REFRESH_COOKIE_NAME,
  AUTH_HAS_SESSION_COOKIE_NAME,
  AUTH_REFRESH_COOKIE_PATH
} from './cookie-defaults'

describe('cookie-defaults', () => {
  it('keeps every value of the table', () => {
    expect({
      AUTH_ACCESS_COOKIE_NAME,
      AUTH_REFRESH_COOKIE_NAME,
      AUTH_HAS_SESSION_COOKIE_NAME,
      AUTH_REFRESH_COOKIE_PATH
    }).toStrictEqual({
      AUTH_ACCESS_COOKIE_NAME: 'access_token',
      AUTH_REFRESH_COOKIE_NAME: 'refresh_token',
      AUTH_HAS_SESSION_COOKIE_NAME: 'has_session',
      AUTH_REFRESH_COOKIE_PATH: '/auth'
    })
  })
})
