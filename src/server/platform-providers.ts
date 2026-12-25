/**
 * @fileoverview The providers the platform plane adds to the module, in one list.
 *
 * Registered only when `controllers.platform` is on. The origin guard and the cookie interceptor
 * are in the list in both delivery modes: each is a no-op in bearer mode.
 *
 * @layer Module
 */

import type { Provider } from '@nestjs/common'

import { JwtPlatformGuard } from './guards/jwt-platform.guard'
import { PlatformOriginGuard } from './guards/platform-origin.guard'
import { PlatformRolesGuard } from './guards/platform-roles.guard'
import { PlatformCookieDeliveryInterceptor } from './interceptors/platform-cookie-delivery.interceptor'
import { PlatformAuthService } from './services/platform-auth.service'

/** The services, guards and interceptor the platform controllers inject. */
export const PLATFORM_PROVIDERS: Provider[] = [
  PlatformAuthService,
  JwtPlatformGuard,
  PlatformRolesGuard,
  PlatformOriginGuard,
  PlatformCookieDeliveryInterceptor
]
