/**
 * @fileoverview Moves the platform credentials between the body and the cookies, in cookie delivery.
 *
 * The controllers of the platform plane answer the same way in both deliveries. In cookie delivery
 * this interceptor turns the answer into cookies: tokens never reach a response body, the MFA temp
 * token is read from its cookie and never from the body, and a route that ends the session clears
 * every cookie. In bearer delivery it does nothing.
 *
 * @layer Interceptor
 */

import { Inject, Injectable, Logger } from '@nestjs/common'
import type { CallHandler, ExecutionContext, NestInterceptor, OnModuleInit } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { Request, Response } from 'express'
import { catchError, map, tap, throwError } from 'rxjs'

import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import {
  PLATFORM_COOKIE_DELIVERY_KEY,
  type PlatformCookieDeliveryRole
} from '../decorators/platform-cookie-delivery.decorator'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { PlatformBearerAuthResponse } from '../services/token-delivery.service'
import { TokenDeliveryService } from '../services/token-delivery.service'

/** The body a platform route answers with: tokens, a challenge, or something else. */
type Answer = Record<string, unknown>

function isRecord(value: unknown): value is Answer {
  return typeof value === 'object' && value !== null
}

/** Whether `value` is the bearer answer of a login, challenge or refresh. */
function isSession(value: Answer): value is Answer & PlatformBearerAuthResponse {
  return typeof value['accessToken'] === 'string' && typeof value['refreshToken'] === 'string'
}

/** Whether `value` is the answer of a login that needs a second factor. */
function isChallenge(value: Answer): value is Answer & { mfaTempToken: string } {
  return value['mfaRequired'] === true && typeof value['mfaTempToken'] === 'string'
}

/** Whether `error` says the MFA temp token can never be used again, so its cookie is dead weight. */
function isTempTokenRefusal(error: unknown): boolean {
  if (!(error instanceof AuthException)) return false
  const body = error.getResponse() as { error: { code: string } }
  return body.error.code === AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID
}

/**
 * Moves the platform credentials between the body and the cookies on the platform routes marked
 * with `PlatformCookieDelivery`. Active only when `platform.tokenDelivery` is `'cookie'`; in bearer
 * delivery it passes every request and response through untouched.
 */
@Injectable()
export class PlatformCookieDeliveryInterceptor implements NestInterceptor, OnModuleInit {
  private readonly logger = new Logger(PlatformCookieDeliveryInterceptor.name)

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(TokenDeliveryService) private readonly delivery: TokenDeliveryService,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions
  ) {}

  /**
   * States once at boot what cookie delivery needs from the host: the library reads `req.cookies`
   * and cannot see whether a parser is mounted, so the warning is always on in cookie delivery.
   */
  onModuleInit(): void {
    if (this.options.platform.tokenDelivery !== 'cookie') return
    this.logger.warn(
      "platform.tokenDelivery is 'cookie': the platform plane reads req.cookies, so cookie-parser (or an equivalent) must be mounted before the routes; without it a login still succeeds, but the session cannot be used: me, refresh and the MFA challenge answer 401."
    )
  }

  /**
   * Clears the platform cookies once the handler succeeded. A refused request (a wrong code, a lock,
   * a store that cannot write) leaves the session alive on the server, so the browser keeps the
   * cookies it needs to try again.
   */
  private clearOnSuccess(next: CallHandler, response: Response): ReturnType<CallHandler['handle']> {
    return next.handle().pipe(
      tap({
        next: () => {
          this.delivery.clearPlatformSession(response)
          this.delivery.clearPlatformMfaTemp(response)
        }
      })
    )
  }

  /**
   * @param context - The execution context.
   * @param next - The handler.
   * @returns The handler's stream, with the credentials moved to and from the cookies.
   * @throws {AuthException} `auth.validation` (400) when a challenge carries the temp token in its body.
   */
  intercept(context: ExecutionContext, next: CallHandler): ReturnType<CallHandler['handle']> {
    const role = this.reflector.get<PlatformCookieDeliveryRole | undefined>(
      PLATFORM_COOKIE_DELIVERY_KEY,
      context.getHandler()
    )
    if (this.options.platform.tokenDelivery !== 'cookie' || role === undefined) {
      return next.handle()
    }

    const http = context.switchToHttp()
    const response = http.getResponse<Response>()

    if (role === 'end') return this.clearOnSuccess(next, response)

    if (role === 'challenge') this.readTempTokenFromCookie(http.getRequest<Request>())

    return next.handle().pipe(
      catchError((error: unknown) => {
        if (role === 'challenge' && isTempTokenRefusal(error)) {
          this.delivery.clearPlatformMfaTemp(response)
        }
        return throwError(() => error)
      }),
      map((answer: unknown) => {
        if (!isRecord(answer)) return answer
        if (isSession(answer)) {
          if (role === 'challenge') this.delivery.clearPlatformMfaTemp(response)
          return this.delivery.deliverPlatformCookieResponse(response, {
            admin: answer.admin,
            accessToken: answer.accessToken,
            rawRefreshToken: answer.refreshToken
          })
        }
        if (isChallenge(answer)) {
          return this.delivery.deliverPlatformMfaChallenge(response, {
            mfaRequired: true,
            mfaTempToken: answer.mfaTempToken
          })
        }
        return answer
      })
    )
  }

  /**
   * Puts the temp token of the cookie where the handler reads it. A token in the body is refused:
   * the cookie is the only carrier, and a route that accepted both would have two to defend.
   */
  private readTempTokenFromCookie(request: Request): void {
    const body: unknown = request.body
    if (isRecord(body) && body['mfaTempToken'] !== undefined) {
      throw new AuthException(AUTH_ERROR_CODES.VALIDATION, [
        {
          field: 'mfaTempToken',
          message: 'mfaTempToken must not be sent in the body when platform.tokenDelivery is cookie'
        }
      ])
    }
    const token = this.delivery.extractPlatformMfaTempToken(request)
    if (typeof token !== 'string') return
    request.body = { ...(isRecord(body) ? body : {}), mfaTempToken: token }
  }
}
