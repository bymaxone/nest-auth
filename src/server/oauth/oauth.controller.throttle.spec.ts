/**
 * @fileoverview `OAuthController`: the two native sign-in routes declare their rate limits, both the
 * library's own (`@AuthRateLimit`, read by `AuthRateLimitGuard`) and the host-side `@Throttle`.
 *
 * A route that loses either decorator is served unlimited without any other test noticing, since a
 * controller test overrides the guards. The metadata is read from the handlers themselves.
 *
 * @layer Test
 */

import { OAuthController } from './oauth.controller'
import { AUTH_RATE_LIMIT_KEY } from '../decorators/auth-rate-limit.decorator'

const THROTTLER_LIMIT = 'THROTTLER:LIMITdefault'
const THROTTLER_TTL = 'THROTTLER:TTLdefault'

/** What a handler declares: the library's limit and the throttler's limit and window. */
function declared(handler: object): { own: unknown; limit: unknown; ttl: unknown } {
  return {
    own: Reflect.getMetadata(AUTH_RATE_LIMIT_KEY, handler),
    limit: Reflect.getMetadata(THROTTLER_LIMIT, handler),
    ttl: Reflect.getMetadata(THROTTLER_TTL, handler)
  }
}

describe('OAuthController rate limits on the native sign-in', () => {
  // Scenario: the ID-token route, `POST :provider/token`. Expected: 5 requests per minute under
  // both decorators. Why: it verifies a signature and fetches keys, and is open to any client.
  it('limits the token route to 5 requests per minute', () => {
    expect(declared(OAuthController.prototype.token)).toEqual({
      own: { limit: 5, ttl: 60_000 },
      limit: 5,
      ttl: 60_000
    })
  })

  // Scenario: the nonce route, `POST :provider/nonce`. Expected: 10 requests per minute under both
  // decorators, a wider window than the token route's, since one sign-in asks for a nonce first.
  it('limits the nonce route to 10 requests per minute', () => {
    expect(declared(OAuthController.prototype.nonce)).toEqual({
      own: { limit: 10, ttl: 60_000 },
      limit: 10,
      ttl: 60_000
    })
  })
})
