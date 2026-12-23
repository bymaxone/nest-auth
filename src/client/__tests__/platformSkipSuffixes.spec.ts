/**
 * Unit tests for `platformSkipSuffixes`: every platform route is classified, from the route tables,
 * as one that issues or ends a session (skipped) or one its own token authorizes (not skipped).
 */

import {
  AUTH_PLATFORM_MFA_ROUTES,
  AUTH_PLATFORM_ROUTES,
  buildAuthRefreshSkipSuffixes
} from '@bymax-one/nest-auth/shared'

import { platformSkipSuffixes } from '../platformSkipSuffixes'

/** The platform routes that issue or end a session: the only ones the platform plane skips. */
const SKIPPED: ReadonlySet<string> = new Set([
  AUTH_PLATFORM_ROUTES.login,
  AUTH_PLATFORM_ROUTES.mfaChallenge,
  AUTH_PLATFORM_ROUTES.refresh,
  AUTH_PLATFORM_ROUTES.logout
])

/** The platform routes its own token authorizes: the token goes to them and a 401 may refresh. */
const AUTHENTICATED: ReadonlySet<string> = new Set([
  AUTH_PLATFORM_ROUTES.me,
  AUTH_PLATFORM_ROUTES.revokeAllSessions,
  AUTH_PLATFORM_ROUTES.wsTicket,
  ...Object.values(AUTH_PLATFORM_MFA_ROUTES)
])

const PLATFORM_ROUTES: readonly string[] = [
  ...Object.values(AUTH_PLATFORM_ROUTES),
  ...Object.values(AUTH_PLATFORM_MFA_ROUTES)
]

describe('platformSkipSuffixes', () => {
  it.each(PLATFORM_ROUTES)(
    'classifies %s as skipped only when it issues or ends a session',
    (route) => {
      // Arrange
      const suffixes = platformSkipSuffixes()

      // Act
      const skipped = suffixes.some((suffix) => suffix.endsWith(`/${route}`))

      // Assert
      expect(skipped).toBe(SKIPPED.has(route))
    }
  )

  // A route in neither set was added to a table and never classified: the next route cannot slip
  // through unnoticed, and none can be in both.
  it.each(PLATFORM_ROUTES)(
    'lists %s as skipped or as authenticated, never both or neither',
    (route) => {
      // Assert
      expect(SKIPPED.has(route) !== AUTHENTICATED.has(route)).toBe(true)
    }
  )

  it.each([['auth'], ['api/v1/auth'], ['/custom/'], ['']])(
    'sends the platform token to the WebSocket ticket route under the prefix %p',
    (prefix) => {
      // Arrange
      const normalized = prefix.replace(/^\/+|\/+$/g, '')
      const base = normalized.length > 0 ? `/${normalized}` : ''

      // Act
      const suffixes = platformSkipSuffixes(prefix)

      // Assert
      expect(suffixes).not.toContain(`${base}/${AUTH_PLATFORM_ROUTES.wsTicket}`)
    }
  )

  it('keeps every route of the shared list that is not a platform route it authorizes', () => {
    // Arrange
    const shared = buildAuthRefreshSkipSuffixes()

    // Act
    const kept = platformSkipSuffixes()

    // Assert
    expect(kept.filter((suffix) => !suffix.includes('/platform/'))).toEqual(
      shared.filter((suffix) => !suffix.includes('/platform/'))
    )
    expect(kept).toContain('/auth/login')
    expect(kept).toContain('/api/auth/client-refresh')
  })

  it.each([['api/v1/auth'], ['/custom/'], ['']])('follows the route prefix %p', (prefix) => {
    // Arrange
    const normalized = prefix.replace(/^\/+|\/+$/g, '')
    const base = normalized.length > 0 ? `/${normalized}` : ''

    // Act
    const suffixes = platformSkipSuffixes(prefix)

    // Assert
    expect(suffixes).toContain(`${base}/${AUTH_PLATFORM_ROUTES.login}`)
    expect(suffixes).not.toContain(`${base}/${AUTH_PLATFORM_ROUTES.me}`)
  })
})
