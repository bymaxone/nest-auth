/**
 * @fileoverview Decides which handlers this library's own limiter enforces, and names the marker that
 * tells an external limiter to skip them.
 *
 * @layer Rate limit
 */
import { GUARDS_METADATA } from '@nestjs/common/constants'
import { Reflector } from '@nestjs/core'

import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_RATE_LIMIT_KEY } from '../decorators/auth-rate-limit.decorator'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'

/** The metadata key `@AuthRateLimit` writes. */
export const AUTH_RATE_LIMIT_METADATA = AUTH_RATE_LIMIT_KEY

/**
 * The metadata key, set to `true` on a handler, that tells another limiter this library already limits
 * the handler. Its value equals the one `@bymax-one/nest-core/rate-limit` exports.
 */
export const BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA = 'bymax-one:rate-limit:external'

/** Reads metadata the way Nest's own guards do, so the library baselines no further built-in. */
const reflector = new Reflector()

/** Whether `AuthRateLimitGuard` is listed among the guards bound on `target`. */
function bindsGuard(target: object): boolean {
  const guards = reflector.get<unknown>(GUARDS_METADATA, target as () => void)
  return Array.isArray(guards) && guards.includes(AuthRateLimitGuard)
}

/** Whether `handler` declares `@AuthRateLimit`. */
export function declaresAuthRateLimit(handler: (...args: never[]) => unknown): boolean {
  return reflector.get<unknown>(AUTH_RATE_LIMIT_KEY, handler) !== undefined
}

/**
 * Whether this library's limiter enforces a limit on a handler in this deployment: the limiter is on,
 * the handler declares `@AuthRateLimit`, and `AuthRateLimitGuard` is bound on the handler or its class.
 *
 * @param handler - The route handler function.
 * @param controller - The class that declares it.
 * @param options - The resolved options; only `rateLimit.enabled` is read.
 * @returns `true` when the limit is enforced.
 */
export function isLimitedByAuthRateLimit(
  handler: (...args: never[]) => unknown,
  controller: abstract new (...args: never[]) => unknown,
  options: { readonly rateLimit: Pick<ResolvedOptions['rateLimit'], 'enabled'> }
): boolean {
  return (
    options.rateLimit.enabled &&
    declaresAuthRateLimit(handler) &&
    (bindsGuard(handler) || bindsGuard(controller))
  )
}

/** Whether a limit is declared on `handler` and no guard enforces it, so the declaration is inert. */
export function declaresUnboundLimit(
  handler: (...args: never[]) => unknown,
  controller: abstract new (...args: never[]) => unknown
): boolean {
  return declaresAuthRateLimit(handler) && !bindsGuard(handler) && !bindsGuard(controller)
}
