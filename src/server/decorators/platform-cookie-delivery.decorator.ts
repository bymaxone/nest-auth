/**
 * @fileoverview Marks what a platform route does to the platform cookies in cookie delivery.
 *
 * @layer Decorator
 */

import { SetMetadata } from '@nestjs/common'

/** Metadata key read by `PlatformCookieDeliveryInterceptor`. */
export const PLATFORM_COOKIE_DELIVERY_KEY = Symbol('bymax:platformCookieDelivery')

/**
 * What a route does with the platform cookies:
 *
 * - `'issue'`: its answer carries tokens (login, refresh) or an MFA challenge, which go into cookies.
 * - `'challenge'`: `'issue'`, and the route reads the MFA temp token from its cookie and clears it.
 * - `'end'`: the session is over (logout, revoke all, MFA enable or disable); the cookies are cleared.
 */
export type PlatformCookieDeliveryRole = 'issue' | 'challenge' | 'end'

/**
 * Declares the route's role. Without it the interceptor leaves the route alone.
 *
 * @param role - What the route does with the cookies.
 */
export const PlatformCookieDelivery = (role: PlatformCookieDeliveryRole): MethodDecorator =>
  SetMetadata(PLATFORM_COOKIE_DELIVERY_KEY, role)
