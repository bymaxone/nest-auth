/**
 * The routes a platform bearer wrapper never sends its token to, and never refreshes on.
 *
 * Client layer. The shared skip list is written for a tenant wrapper: it holds the whole platform
 * surface, because a tenant token must never go to it and a tenant refresh cannot repair another
 * plane's credential. For the platform plane the same reasoning keeps only the routes that issue or
 * end a session; the JWT-guarded ones (`me`, the session revocation, the WebSocket ticket, the MFA
 * management routes) are the ones its own token is for.
 */

import {
  AUTH_PLATFORM_MFA_ROUTES,
  AUTH_PLATFORM_ROUTES,
  buildAuthRefreshSkipSuffixes
} from '@bymax-one/nest-auth/shared'

/**
 * The pathname suffixes a platform wrapper skips: the shared list without the routes its own token
 * authorizes.
 *
 * @param routePrefix - The server's `routePrefix`; default `'auth'`.
 * @returns The suffixes, in the shared list's order.
 */
export function platformSkipSuffixes(routePrefix?: string): readonly string[] {
  // The platform routes guarded by the platform JWT: the token goes to them, and a 401 may refresh.
  const authenticated: readonly string[] = [
    AUTH_PLATFORM_ROUTES.me,
    AUTH_PLATFORM_ROUTES.revokeAllSessions,
    AUTH_PLATFORM_ROUTES.wsTicket,
    ...Object.values(AUTH_PLATFORM_MFA_ROUTES)
  ]
  return buildAuthRefreshSkipSuffixes(routePrefix).filter(
    (suffix) => !authenticated.some((route) => suffix.endsWith(`/${route}`))
  )
}
