/**
 * @fileoverview The module that carries the services of the `rate-limit` subpath.
 *
 * @layer Rate limit
 */
import { Module } from '@nestjs/common'
import type { DynamicModule } from '@nestjs/common'

import { AuthRateLimitIdentity, BYMAX_AUTH_RATE_LIMIT_PLANES } from '@bymax-one/nest-auth'
import type { AuthRateLimitPlane } from '@bymax-one/nest-auth'

import { AuthRateLimitDescriptionService } from './auth-rate-limit-description.service'

/** Every plane, keyed so that adding one to `AuthRateLimitPlane` fails to compile until it is listed here. */
const PLANES: Readonly<Record<AuthRateLimitPlane, true>> = {
  'api-key': true,
  dashboard: true,
  platform: true
}

/** Refuses a `planes` value that is not a list of the three planes; the message never carries the value. */
function assertPlanes(planes: unknown): void {
  if (planes === undefined) return
  if (
    !Array.isArray(planes) ||
    !planes.every((plane) => typeof plane === 'string' && Object.hasOwn(PLANES, plane))
  ) {
    throw new Error(
      "BymaxAuthRateLimitModule: `planes` must list only 'api-key', 'dashboard' or 'platform'"
    )
  }
}

/** What `BymaxAuthRateLimitModule.forRoot` takes. */
export interface BymaxAuthRateLimitModuleOptions {
  /** The module `BymaxAuthModule.register` or `registerAsync` returned, the same registration the host imports. */
  auth: DynamicModule
  /** The kinds of caller `AuthRateLimitIdentity` names. Defaults to all three: `'api-key'`, `'dashboard'` and `'platform'`. */
  planes?: readonly AuthRateLimitPlane[]
  /** Makes the module global. Defaults to `false`. */
  isGlobal?: boolean
}

/**
 * The rate-limit surface of `@bymax-one/nest-auth`: services and metadata for a host's own limiter. It
 * registers no guard, no controller and no route.
 */
@Module({})
export class BymaxAuthRateLimitModule {
  /**
   * Registers the services next to an existing `BymaxAuthModule` registration.
   *
   * @param options - The registration of the main module, and whether this module is global.
   * @throws {Error} When `planes` holds anything but `'api-key'`, `'dashboard'` or `'platform'`.
   */
  static forRoot(options: BymaxAuthRateLimitModuleOptions): DynamicModule {
    assertPlanes(options.planes)
    return {
      module: BymaxAuthRateLimitModule,
      global: options.isGlobal === true,
      imports: [options.auth],
      providers: [
        AuthRateLimitDescriptionService,
        AuthRateLimitIdentity,
        { provide: BYMAX_AUTH_RATE_LIMIT_PLANES, useValue: options.planes }
      ],
      exports: [AuthRateLimitDescriptionService, AuthRateLimitIdentity]
    }
  }
}
