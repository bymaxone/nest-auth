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
    return this.capabilities.respond(req.headers['if-none-match'], res)
  }
}
