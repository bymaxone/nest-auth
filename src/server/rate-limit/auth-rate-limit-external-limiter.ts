/**
 * @fileoverview The per-application answer to `@bymax-one/nest-core`'s external-limiter port: which
 * routes this application's own limiter already counts.
 *
 * @layer Rate limit
 */
import { Inject, Injectable } from '@nestjs/common'

import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { isLimitedByAuthRateLimit } from './auth-rate-limit-marker'

/**
 * The registry key `BYMAX_RATE_LIMIT_EXTERNAL_LIMITER` of `@bymax-one/nest-core` is minted with. Core is
 * an optional peer, so the key is spelled out here instead of imported; a spec holds it equal to the
 * export.
 */
export const BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_TOKEN: unique symbol = Symbol.for(
  '@bymax-one/nest-core:rate-limit-external-limiter'
)

/**
 * The registry key `BYMAX_RATE_LIMIT_OPTIONS` of `@bymax-one/nest-core` is minted with. Core binds it once
 * its limiter is wired, so a provider under it tells this library a core limiter runs in the application.
 * Spelled out for the same reason as the key above.
 */
export const BYMAX_RATE_LIMIT_OPTIONS_TOKEN: unique symbol = Symbol.for(
  '@bymax-one/nest-core:rate-limit-options'
)

/**
 * Answers, for the application that owns it, whether this library limits a route itself, so the core
 * limiter of that same application skips it. Reads this application's options, not a value shared with
 * other applications built from the same controller classes.
 */
@Injectable()
export class AuthRateLimitExternalLimiter {
  constructor(@Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions) {}

  /**
   * @param controller - The controller class.
   * @param handler - The route handler function.
   * @returns `true` only while the limiter is on, the handler declares `@AuthRateLimit` and
   *   `AuthRateLimitGuard` is bound on the handler or its controller.
   */
  limitsElsewhere(controller: Function, handler: Function): boolean {
    return isLimitedByAuthRateLimit(
      handler as (...args: never[]) => unknown,
      controller as abstract new (...args: never[]) => unknown,
      this.options
    )
  }
}
