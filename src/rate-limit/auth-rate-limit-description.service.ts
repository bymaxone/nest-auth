/**
 * @fileoverview Describes the limits this library enforces, for an administration screen.
 *
 * @layer Rate limit
 */
import { Inject, Injectable } from '@nestjs/common'

import { AuthRateLimitMarkerService, BYMAX_AUTH_OPTIONS } from '@bymax-one/nest-auth'
import type { AuthRateLimitRoute, ResolvedOptions } from '@bymax-one/nest-auth'

/** What `AuthRateLimitDescriptionService.describe` returns. */
export interface AuthRateLimitDescription {
  /** `rateLimit.enabled`. */
  readonly isEnabled: boolean
  /** `rateLimit.clientIpSource`. */
  readonly clientIpSource: 'peer' | 'trusted-proxy'
  /** What a counter is keyed by. Fixed for this limiter. */
  readonly key: 'address-per-route'
  /** Whether the identity port is served by this library, and for which credentials. */
  readonly identity: {
    readonly isAvailable: boolean
    readonly planes: readonly ('dashboard' | 'platform' | 'apiKey')[]
  }
  /** Every handler that declares a limit, sorted by handler name. */
  readonly routes: readonly AuthRateLimitRoute[]
}

/** Lists every limit this deployment declares next to whether it is enforced. */
@Injectable()
export class AuthRateLimitDescriptionService {
  constructor(
    @Inject(AuthRateLimitMarkerService) private readonly marker: AuthRateLimitMarkerService,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions
  ) {}

  /** @returns The limiter's settings and one row per limited handler. */
  describe(): AuthRateLimitDescription {
    return {
      isEnabled: this.options.rateLimit.enabled,
      clientIpSource: this.options.rateLimit.clientIpSource,
      key: 'address-per-route',
      identity: { isAvailable: false, planes: [] },
      routes: this.marker.routes()
    }
  }
}
