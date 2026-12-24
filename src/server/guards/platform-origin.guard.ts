/**
 * @fileoverview The origin check of the platform plane in cookie delivery.
 *
 * A browser attaches the platform cookies to a request on its own, so a state-changing request has
 * to prove where it came from. This check fails closed: a request that cannot be placed is refused.
 * In bearer delivery the credential is a header the page must set itself, so the dashboard's
 * `TrustedOriginGuard` check applies in its place.
 *
 * @layer Guard
 */

import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common'
import type { CanActivate, ExecutionContext } from '@nestjs/common'
import type { Request } from 'express'

import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { HTTP_ORIGIN_PROTOCOLS } from '../constants/http-origin-protocols'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { TrustedOriginGuard } from './trusted-origin.guard'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/** Whether the request declares a body: a non-zero length, or a chunked transfer. */
function carriesBody(request: Request): boolean {
  const length = request.headers['content-length']
  return (
    request.headers['transfer-encoding'] !== undefined || (length !== undefined && length !== '0')
  )
}

const OWN_FETCH_SITES = new Set(['same-origin', 'none'])

/** The origin of a `Referer` header, or `undefined` when it is not an absolute http(s) URL. */
function refererOrigin(referer: unknown): string | undefined {
  if (typeof referer !== 'string') return undefined
  if (!URL.canParse(referer)) return undefined
  const url = new URL(referer)
  return HTTP_ORIGIN_PROTOCOLS.has(url.protocol) ? url.origin : undefined
}

/**
 * Whether a request may use the platform cookies.
 *
 * `Sec-Fetch-Site` decides when the browser sent it: `same-origin` and `none` pass, `same-site`
 * passes only with a listed origin (a sibling subdomain is not the console unless the host says
 * so), and every other value, `cross-site` included, is refused whatever the origin says. Without
 * it, or for `same-site`, the `Origin` header, or the origin of the `Referer` when there is no
 * `Origin`, must be listed. A request with neither is refused. Safe methods pass: they write nothing.
 *
 * @param request - The request.
 * @param trustedOrigins - The origins the host listed in `platform.trustedOrigins`.
 * @returns `true` when the request may proceed.
 */
export function isPlatformRequestTrusted(
  request: Request,
  trustedOrigins: readonly string[]
): boolean {
  if (SAFE_METHODS.has(request.method)) return true

  const fetchSite = request.headers['sec-fetch-site']
  if (typeof fetchSite === 'string') {
    if (OWN_FETCH_SITES.has(fetchSite)) return true
    if (fetchSite !== 'same-site') return false
  }

  const origin: unknown = request.headers['origin']
  const claimed = typeof origin === 'string' ? origin : refererOrigin(request.headers['referer'])
  return claimed !== undefined && trustedOrigins.includes(claimed)
}

/**
 * Refuses a state-changing platform request that does not come from a listed origin, in cookie
 * delivery, and one that carries a body that is not JSON (a form post is the request a browser
 * sends without a preflight). In bearer delivery it applies the dashboard's `TrustedOriginGuard`
 * unchanged, so the platform controllers carry one origin guard, not two.
 *
 * @throws {AuthException} `auth.untrusted_origin` (403).
 * @throws {HttpException} `415` in the `auth.validation` envelope for a body that is not JSON.
 */
@Injectable()
export class PlatformOriginGuard implements CanActivate {
  private readonly dashboardCheck: TrustedOriginGuard

  constructor(@Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions) {
    this.dashboardCheck = new TrustedOriginGuard(options)
  }

  /**
   * @param context - The execution context.
   * @returns `true` when the request may proceed.
   */
  canActivate(context: ExecutionContext): boolean {
    const { tokenDelivery, trustedOrigins } = this.options.platform
    if (tokenDelivery !== 'cookie') return this.dashboardCheck.canActivate(context)
    const request = context.switchToHttp().getRequest<Request>()
    if (!isPlatformRequestTrusted(request, trustedOrigins)) {
      throw new AuthException(AUTH_ERROR_CODES.UNTRUSTED_ORIGIN)
    }
    if (!SAFE_METHODS.has(request.method) && carriesBody(request) && !request.is('json')) {
      throw new HttpException(
        {
          error: {
            code: AUTH_ERROR_CODES.VALIDATION,
            message: 'A request with a body must be application/json.',
            details: null
          }
        },
        HttpStatus.UNSUPPORTED_MEDIA_TYPE
      )
    }
    return true
  }
}
