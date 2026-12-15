/**
 * @fileoverview The public route that tells a client what this deployment offers.
 *
 * @layer Controller
 */

import { Controller, Get, Inject, Req, Res, UseGuards, UseInterceptors } from '@nestjs/common'
import type { Request, Response } from 'express'

import type { AuthCapabilities } from '../../shared/types/capabilities.types'
import { AUTH_THROTTLE_CONFIGS } from '../constants/throttle-configs'
import { AuthRateLimit } from '../decorators/auth-rate-limit.decorator'
import { Public } from '../decorators/public.decorator'
import { Throttle } from '../decorators/throttle.decorator'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { RequestEncodingGuard } from '../guards/request-encoding.guard'
import { RequestDeadlineInterceptor } from '../interceptors/request-deadline.interceptor'
import { AuthCapabilitiesService } from '../services/auth-capabilities.service'

/** How long a shared cache may keep the answer, in seconds. */
const CAPABILITIES_MAX_AGE_SECONDS = 300

/**
 * Whether an `If-None-Match` header names the current entity tag.
 *
 * The comparison is the weak one RFC 9110 section 13.1.2 prescribes for a conditional `GET`: a
 * `W/` prefix is ignored, and `*` matches any current representation.
 *
 * @param header - The raw header value, when the request carried one.
 * @param etag - The quoted entity tag of the current value.
 */
function matchesEntityTag(header: string | undefined, etag: string): boolean {
  if (header === undefined) return false
  return header.split(',').some((candidate) => {
    const tag = candidate.trim().replace(/^W\//, '')
    return tag === '*' || tag === etag
  })
}

/**
 * `GET capabilities` (`controllers.capabilities: true`).
 *
 * The one route of this library that a shared cache may keep, because its answer is the same for
 * every caller and changes only when the process restarts. It therefore does not apply
 * `NoStoreInterceptor`.
 */
@UseInterceptors(RequestDeadlineInterceptor)
@Controller()
@UseGuards(RequestEncodingGuard, AuthRateLimitGuard)
export class CapabilitiesController {
  constructor(
    @Inject(AuthCapabilitiesService) private readonly capabilities: AuthCapabilitiesService
  ) {}

  /**
   * Answers the capabilities, or `304` with no body when the caller already holds them.
   *
   * @param req - Incoming request, for `If-None-Match`.
   * @param res - The response; only its header setter and status are used.
   * @returns The capabilities, or nothing for a `304`.
   */
  @Public()
  @Throttle(AUTH_THROTTLE_CONFIGS.capabilities)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.capabilities)
  @Get('capabilities')
  describe(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Pick<Response, 'setHeader' | 'status'>
  ): AuthCapabilities | undefined {
    const value = this.capabilities.describeCapabilities()
    const etag = `"${value.etag}"`
    res.setHeader('Cache-Control', `public, max-age=${CAPABILITIES_MAX_AGE_SECONDS}`)
    res.setHeader('ETag', etag)
    if (matchesEntityTag(req.headers['if-none-match'], etag)) {
      res.status(304)
      return undefined
    }
    return value
  }
}
