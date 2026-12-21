/**
 * @fileoverview The one decision per handler that the external-limiter marker records for the whole
 * process, because the marker lives on the handler function and every application built from the same
 * controller classes shares that function.
 *
 * @layer Rate limit
 */
import { SetMetadata } from '@nestjs/common'

import { BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA } from './auth-rate-limit-marker'

type Handler = (...args: never[]) => unknown

/** What the applications of this process have declared for one handler so far. */
type Seen = 'enforced' | 'disabled' | 'mixed'

/** The handlers some application declared, keyed by the function itself so a dropped class frees its entry. */
const DECLARED = new WeakMap<Handler, Seen>()

/** Which way the applications of this process hand a handler to another limiter. */
type Mode = 'marker' | 'port' | 'conflict'

/** How each handler is handed over, keyed by the function itself for the same reason as `DECLARED`. */
const MODES = new WeakMap<Handler, Mode>()

/**
 * Records whether an application writes the marker (`rateLimit.writeExternalMarker`) or leaves the answer to
 * its own port, and reports a disagreement.
 *
 * A limiter reads the marker from the handler function, which every application of the process shares, so
 * one application that writes `true` makes another application's route uncounted whatever its own port says.
 * Two applications that disagree are therefore refused, in either start order, rather than left to leak.
 *
 * @param handler - The handler function that declares `@AuthRateLimit`.
 * @param writesMarker - Whether this application writes the marker.
 * @returns `true` when another application of the process handed this handler over the other way.
 */
export function recordMarkerMode(handler: Handler, writesMarker: boolean): boolean {
  const before = MODES.get(handler)
  const own: Mode = writesMarker ? 'marker' : 'port'
  const after: Mode = before === undefined || before === own ? own : 'conflict'
  MODES.set(handler, after)
  return after === 'conflict'
}

/**
 * Records that an application enforces, or does not enforce, the limit of `handler`, and writes the marker.
 *
 * The marker fails closed: a global limiter skips the route only while every application that declared the
 * limit enforces it. Once any application declares it disabled, the value is `false` for the life of the
 * process whatever order the applications started in, so the worst case is a route counted twice, never one
 * nobody counts.
 *
 * @param handler - The handler function that declares `@AuthRateLimit`.
 * @param isEnforced - Whether this application's limiter enforces the limit.
 * @returns Whether this call is the first to see enforcing and non-enforcing applications on the handler.
 */
export function recordMarkerDecision(handler: Handler, isEnforced: boolean): boolean {
  const before = DECLARED.get(handler)
  const own: Seen = isEnforced ? 'enforced' : 'disabled'
  const after: Seen = before === undefined || before === own ? own : 'mixed'
  DECLARED.set(handler, after)
  // Written through `SetMetadata`, the decorator Nest itself ships, on the handler function.
  SetMetadata(BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA, after === 'enforced')(handler)
  return after === 'mixed' && before !== 'mixed'
}

/**
 * Whether a global limiter skips `handler` right now: `true` only while every application that declared its
 * limit enforces it. Read when asked, so a row built before a later application booted still reports the
 * value the marker holds.
 *
 * @param handler - The handler function that declares `@AuthRateLimit`.
 */
export function isMarkedExternal(handler: Handler): boolean {
  return DECLARED.get(handler) === 'enforced'
}
