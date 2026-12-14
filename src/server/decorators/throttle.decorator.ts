/**
 * @fileoverview The library's `@Throttle`: the metadata the host's `ThrottlerGuard` reads, written
 * without importing `@nestjs/throttler`, an optional peer. A lookup at load time would miss in a
 * server bundled by a tool that does not follow it, and the limits would vanish without a word.
 *
 * The key names are not part of the package's public API. They come from its
 * `throttler.decorator.js` and `throttler.constants.js` (6.8.0), and `throttle.decorator.spec.ts`
 * compares every route with the package's own decorator, at the declared floor too.
 *
 * @layer Decorators
 */

import { applyDecorators, SetMetadata } from '@nestjs/common'

/** The limit of one named throttler on a route. */
interface RouteThrottle {
  limit: number
  ttl: number
  blockDuration?: number
  getTracker?: unknown
  generateKey?: unknown
}

/**
 * Declares a route's limit for the host's `ThrottlerGuard`. Inert without one.
 *
 * @param options - The limit of each named throttler.
 * @returns The method or class decorator.
 */
export const Throttle = (
  options: Record<string, RouteThrottle>
): ClassDecorator & MethodDecorator =>
  applyDecorators(
    ...Object.entries(options).flatMap(([name, route]) => [
      SetMetadata(`THROTTLER:TTL${name}`, route.ttl),
      SetMetadata(`THROTTLER:LIMIT${name}`, route.limit),
      SetMetadata(`THROTTLER:BLOCK_DURATION${name}`, route.blockDuration),
      SetMetadata(`THROTTLER:TRACKER${name}`, route.getTracker),
      SetMetadata(`THROTTLER:KEY_GENERATOR${name}`, route.generateKey)
    ])
  )
