/**
 * @fileoverview `GET tenants/probe?host=`: whether a tenant owns a host.
 *
 * Public, cacheable for a minute, and bounded: a value longer than 253 characters answers
 * `{ exists: false }` without touching the registry, and the gate's host normaliser decides what
 * else is a host name, so the probe and `registryTenantResolver` read every host alike. The probe
 * needs `registryTenantResolver` as the `tenantIdResolver`: it answers from the base domain that
 * resolver holds. The answer is the
 * same for a tenant of any status, so it says nothing about a suspension. A registry outage is
 * a 503 that no cache may keep.
 *
 * @layer Controllers
 */

import { Controller, Get, Inject, Query, Res, UseGuards, UseInterceptors } from '@nestjs/common'
import type { Response } from 'express'

import { AUTH_THROTTLE_CONFIGS } from '../constants/throttle-configs'
import { AuthRateLimit } from '../decorators/auth-rate-limit.decorator'
import { Public } from '../decorators/public.decorator'
import { Throttle } from '../decorators/throttle.decorator'
import { AuthException } from '../errors/auth-exception'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { RequestEncodingGuard } from '../guards/request-encoding.guard'
import { RequestDeadlineInterceptor } from '../interceptors/request-deadline.interceptor'
import { TenantGateService } from '../services/tenant-gate.service'
import { Pinned, pinned } from '../utils/settle'

/** The longest host name DNS allows, in characters. */
const MAX_HOST_LENGTH = 253

/** The body of a probe answer. */
export interface TenantProbeResponse {
  readonly exists: boolean
}

/**
 * `GET tenants/probe` (`controllers.tenantProbe: true`).
 */
@UseInterceptors(RequestDeadlineInterceptor)
@Controller()
@UseGuards(RequestEncodingGuard, AuthRateLimitGuard)
export class TenantProbeController {
  constructor(@Inject(TenantGateService) private readonly gate: TenantGateService) {}

  /**
   * Answers whether a tenant owns the host.
   *
   * @param host - The host to look up; an internationalised name is read as its `xn--` form.
   * @param res - The response, for its cache headers.
   * @returns `{ exists }`; `false` for any value that is not a host name.
   * @throws {AuthException} `auth.tenant_registry_unavailable` (503, `no-store`) when the registry cannot answer.
   */
  @Public()
  @Throttle(AUTH_THROTTLE_CONFIGS.tenantProbe)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.tenantProbe)
  @Get('tenants/probe')
  @Pinned()
  async probe(
    @Query('host') host: unknown,
    @Res({ passthrough: true }) res: Pick<Response, 'setHeader'>
  ): Promise<TenantProbeResponse> {
    if (typeof host !== 'string' || host.length > MAX_HOST_LENGTH) {
      res.setHeader('Cache-Control', 'public, max-age=60')
      return { exists: false }
    }
    try {
      const exists = await pinned(this.gate.probe(host))
      res.setHeader('Cache-Control', 'public, max-age=60')
      return { exists }
    } catch (error: unknown) {
      if (error instanceof AuthException) res.setHeader('Cache-Control', 'no-store')
      throw error
    }
  }
}
