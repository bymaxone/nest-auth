/**
 * @fileoverview The optional `rate-limit` subpath: what a host's own limiter needs from this library.
 *
 * @layer Rate limit
 */

export { BymaxAuthRateLimitModule } from './bymax-auth-rate-limit.module'
export type { BymaxAuthRateLimitModuleOptions } from './bymax-auth-rate-limit.module'
export { AuthRateLimitDescriptionService } from './auth-rate-limit-description.service'
export type { AuthRateLimitDescription } from './auth-rate-limit-description.service'
export {
  AUTH_RATE_LIMIT_API_KEY_TENANT,
  AUTH_RATE_LIMIT_METADATA,
  AUTH_RATE_LIMIT_PLATFORM_TENANT,
  AuthRateLimitIdentity,
  readAuthenticatedRateLimitSubject,
  BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA,
  isLimitedByAuthRateLimit
} from '@bymax-one/nest-auth'
export type {
  AuthRateLimitPlane,
  AuthRateLimitRoute,
  AuthRateLimitSubject
} from '@bymax-one/nest-auth'
