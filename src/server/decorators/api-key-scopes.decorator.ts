/**
 * @fileoverview `@ApiKeyScopes()` and `@ApiKeyAnyScope()` — declare the scopes a service-key route
 * requires: all of one set, at least one of another.
 *
 * @layer Decorator
 */

import { SetMetadata } from '@nestjs/common'

/** Metadata key under which a route's required scopes are stored. */
export const API_KEY_SCOPES_KEY = Symbol('bymax:apiKeyScopes')

/**
 * Declares the scopes a route requires. A key must hold ALL of them.
 *
 * The low-level declaration, for a host that binds `ApiKeyGuard` at controller level or
 * globally. Most routes want {@link ServiceKey}, which also lets the route past the user JWT
 * guards and binds the guard, so the three cannot be separated by mistake.
 *
 * The most specific declaration wins (handler over class). An empty list counts as no
 * declaration, and a route with no declaration is refused.
 *
 * @param scopes - The required scopes, each from `apiKeys.scopes`.
 *
 * @example
 * ```typescript
 * @UseGuards(ApiKeyGuard)
 * @ApiKeyScopes('read')
 * @Get('videos')
 * list() { ... }
 * ```
 */
export const ApiKeyScopes = (...scopes: string[]): MethodDecorator & ClassDecorator =>
  SetMetadata(API_KEY_SCOPES_KEY, scopes)

/** Metadata key under which a route's any-of scopes are stored. */
export const API_KEY_ANY_SCOPES_KEY = Symbol('bymax:apiKeyAnyScopes')

/**
 * Declares a set of scopes of which a key must hold AT LEAST ONE.
 *
 * Combined with {@link ApiKeyScopes} on the same route, the key must hold all of the first set and
 * one of this one. There is no hierarchy and no wildcard: a scope grants exactly itself, and a
 * route declaring neither set is refused.
 *
 * The most specific declaration wins (handler over class), independently of {@link ApiKeyScopes}.
 *
 * @param scopes - The accepted scopes, each from `apiKeys.scopes`. At least one: an empty
 *   declaration is a programming error and throws when the decorator is applied.
 * @throws Error when no scope is given.
 *
 * @example
 * ```typescript
 * @UseGuards(ApiKeyGuard)
 * @ApiKeyAnyScope('read', 'operate')
 * @Get('videos')
 * list() { ... }
 * ```
 */
export const ApiKeyAnyScope = (...scopes: string[]): MethodDecorator & ClassDecorator => {
  if (scopes.length === 0) {
    throw new Error('[BymaxAuthModule] ApiKeyAnyScope() needs at least one scope')
  }
  return SetMetadata(API_KEY_ANY_SCOPES_KEY, scopes)
}
