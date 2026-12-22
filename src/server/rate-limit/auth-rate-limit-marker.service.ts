/**
 * @fileoverview Marks, once the application is composed, the handlers this library limits itself, and
 * refuses to boot when a declared limit has no guard to enforce it.
 *
 * @layer Rate limit
 */
import { Inject, Injectable, Logger } from '@nestjs/common'
import type { OnModuleInit } from '@nestjs/common'
import { DiscoveryService, MetadataScanner, ModuleRef, Reflector } from '@nestjs/core'

import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_RATE_LIMIT_KEY } from '../decorators/auth-rate-limit.decorator'
import type { AuthRateLimitWindow } from '../decorators/auth-rate-limit.decorator'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { logEvent } from '../observability/log-event'
import {
  isMarkedExternal,
  recordMarkerDecision,
  recordMarkerMode
} from './auth-rate-limit-decision'
import {
  AuthRateLimitExternalLimiter,
  BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_TOKEN,
  BYMAX_RATE_LIMIT_OPTIONS_TOKEN
} from './auth-rate-limit-external-limiter'
import { declaresUnboundLimit, isLimitedByAuthRateLimit } from './auth-rate-limit-marker'

/** Milliseconds in one second, for the window conversion. */
const MS_PER_SECOND = 1_000

/**
 * Where the process records that the unread-marker warning was written. A key on `globalThis` rather than a
 * module variable, so a second copy of this package in the process does not write it again.
 */
const UNREAD_WARNED = Symbol.for('@bymax-one/nest-auth:rate-limit-marker-unread-warned')

/** One handler that declares `@AuthRateLimit`, as the deployment enforces it. */
export interface AuthRateLimitRoute {
  /** `<ControllerClass>.<handler>`. */
  readonly handler: string
  /** Requests allowed inside the window. */
  readonly limit: number
  /** Window length in seconds. */
  readonly windowSeconds: number
  /** Whether this library's limiter enforces the limit in this deployment. */
  readonly isEnforced: boolean
  /**
   * Whether a limiter that honours this library's declaration skips the handler: this application's own
   * answer, or, with `rateLimit.writeExternalMarker`, whether the shared marker reads `true`.
   */
  readonly isSkippedByGlobalLimiter: boolean
}

type Handler = (...args: never[]) => unknown
type Controller = abstract new (...args: never[]) => unknown

/** Throws for a declared limit no guard enforces, or for applications that disagree about the marker. */
function refuseUnsound(inert: readonly string[], disagreed: readonly string[]): void {
  if (inert.length > 0) {
    throw new Error(
      `@AuthRateLimit is declared without AuthRateLimitGuard bound on the handler or its controller, ` +
        `so the limit would never be enforced: ${inert.join(', ')}.`
    )
  }
  if (disagreed.length > 0) {
    throw new Error(
      `rateLimit.writeExternalMarker differs between applications of this process that share ` +
        `${disagreed.join(', ')}. The marker is one value on the handler function, so an application that ` +
        `writes it makes another one's route uncounted by a limiter that reads it. Set it the same in every ` +
        `application.`
    )
  }
}

/**
 * Keeps the table that `AuthRateLimitDescriptionService` reads and, with `rateLimit.writeExternalMarker`,
 * writes the external-limiter marker on every handler this library limits.
 *
 * @remarks
 * Which routes this library limits depends on `rateLimit.enabled` and on the guard being bound, so it is
 * decided at module initialisation, not by a decorator. By default another limiter learns it per
 * application from `AuthRateLimitExternalLimiter`, and no metadata is written.
 *
 * With `writeExternalMarker` the value is one metadata entry on the handler function, shared by every
 * application of the process built from the same controller classes, so it fails closed: it reads `true`
 * only while every such application enforces the limit, and a process where some enforce it and some do
 * not counts the enforcing application's route twice. An application that leaves the option unset beside
 * one that sets it is refused at startup, because the marker would make a limiter skip its routes.
 */
@Injectable()
export class AuthRateLimitMarkerService implements OnModuleInit {
  private readonly logger = new Logger(AuthRateLimitMarkerService.name)
  private table: readonly AuthRateLimitRoute[] = Object.freeze([])

  constructor(
    @Inject(DiscoveryService) private readonly discovery: DiscoveryService,
    @Inject(MetadataScanner) private readonly scanner: MetadataScanner,
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions
  ) {}

  /** Marks the handlers, builds the table, and throws when a declared limit has no guard. */
  onModuleInit(): void {
    const routes: AuthRateLimitRoute[] = []
    const inert: string[] = []
    const disagreed: string[] = []
    for (const { metatype } of this.discovery.getControllers()) {
      // Read from the class, not from an instance: a request-scoped controller has none at startup.
      const controller = metatype as Controller
      const prototype = controller.prototype as Record<string, Handler>
      for (const name of this.scanner.getAllMethodNames(prototype)) {
        const handler = prototype[name] as Handler
        const window = this.reflector.get<AuthRateLimitWindow | undefined>(
          AUTH_RATE_LIMIT_KEY,
          handler
        )
        if (window === undefined) continue
        const label = `${controller.name}.${name}`
        if (declaresUnboundLimit(handler, controller)) inert.push(label)
        const isEnforced = isLimitedByAuthRateLimit(handler, controller, this.options)
        const writesMarker = this.options.rateLimit.writeExternalMarker
        if (recordMarkerMode(handler, writesMarker)) disagreed.push(label)
        else if (writesMarker && recordMarkerDecision(handler, isEnforced)) {
          logEvent(this.logger, 'AUTH_RATE_LIMIT_MARKER_MIXED', { handler: label })
        }
        routes.push({
          handler: label,
          limit: window.limit,
          windowSeconds: Math.max(1, Math.ceil(window.ttl / MS_PER_SECOND)),
          isEnforced,
          get isSkippedByGlobalLimiter() {
            return writesMarker ? isMarkedExternal(handler) : isEnforced
          }
        })
      }
    }
    refuseUnsound(inert, disagreed)
    // `localeCompare` returns 0 for equal labels, so same-named controllers keep one row each.
    routes.sort((a, b) => a.handler.localeCompare(b.handler, 'en'))
    this.table = Object.freeze(routes.map((route) => Object.freeze(route)))
    this.warnWhenMarkerGoesUnread()
  }

  /**
   * Logs, once per process, that routes this library limits carry no marker and no core limiter of this
   * application asks the port, so a limiter that is not core's and reads the marker counts them again.
   * Silent when the marker is written, when nothing is limited here, and when core's limiter is wired.
   */
  private warnWhenMarkerGoesUnread(): void {
    if (Reflect.get(globalThis, UNREAD_WARNED) === true) return
    if (this.options.rateLimit.writeExternalMarker) return
    if (!this.table.some((route) => route.isEnforced)) return
    if (this.runsCoreLimiter()) return
    Reflect.set(globalThis, UNREAD_WARNED, true)
    logEvent(this.logger, 'AUTH_RATE_LIMIT_MARKER_UNREAD')
  }

  /**
   * Whether core's limiter is wired in this application, which binds its options under a known key.
   *
   * Assumes core binds that provider as a singleton: `ModuleRef.get` throws for a request-scoped or
   * transient provider, and the catch below would read that as "not wired" and log one extra warning.
   * Core binds it as a singleton today, and `test/e2e/unread-marker-warning-core.e2e-spec.ts` boots
   * core's real module, so a change of scope turns that test red.
   */
  private runsCoreLimiter(): boolean {
    try {
      this.moduleRef.get(BYMAX_RATE_LIMIT_OPTIONS_TOKEN, { strict: false })
      return true
    } catch {
      // Nest throws for a key nothing binds, which is the answer here.
      return false
    }
  }

  /** The handlers that declare a limit, sorted by name and frozen. Empty before initialisation. */
  routes(): readonly AuthRateLimitRoute[] {
    return this.table
  }
}

/**
 * The guard and the service that marks what it limits. Registered, and exported, together: the guard
 * is what a host binds, and the marker is what reads that binding at startup.
 */
export const RATE_LIMIT_PROVIDERS = [
  AuthRateLimitGuard,
  AuthRateLimitMarkerService,
  { provide: BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_TOKEN, useClass: AuthRateLimitExternalLimiter }
]
