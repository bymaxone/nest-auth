/**
 * @fileoverview Names who a request belongs to, for a host's own limiter: a service key, a dashboard
 * user or a platform operator, verified the way the guards verify them.
 *
 * @layer Rate limit
 */
import { Inject, Injectable, Logger, Optional } from '@nestjs/common'

import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { logEvent } from '../observability/log-event'
import { isServiceUnavailable } from '../redis/redis-outage'
import { ApiKeyVerifierService } from '../services/api-key-verifier.service'
import { AuthTokenVerifierService } from '../services/auth-token-verifier.service'
import { TokenDeliveryService } from '../services/token-delivery.service'
import { hasOwn } from '../utils/captured-builtins'
import type { HandshakeLike } from '../utils/handshake-request'
import { checked, pinned, PinnedAll } from '../utils/settle'

/** The tenant a platform operator is counted under. No tenant id may start with `~`. */
export const AUTH_RATE_LIMIT_PLATFORM_TENANT = '~platform'

/** The tenant an installation-level service key is counted under. No tenant id may start with `~`. */
export const AUTH_RATE_LIMIT_API_KEY_TENANT = '~apikey'

/** The injection token of the planes `identify` resolves. */
export const BYMAX_AUTH_RATE_LIMIT_PLANES = Symbol('BYMAX_AUTH_RATE_LIMIT_PLANES')

/** A kind of caller `identify` can name. */
export type AuthRateLimitPlane = 'api-key' | 'dashboard' | 'platform'

/** Who a request belongs to: the shape the host's limiter counts by. */
export interface AuthRateLimitSubject {
  /** The tenant, or a reserved name beginning with `~` for a caller that has none. */
  readonly tenantId: string
  /** The key id or the user id; never empty. */
  readonly subjectId: string
}

const ALL_PLANES: readonly AuthRateLimitPlane[] = ['api-key', 'dashboard', 'platform']

/** How long a repeated event is held back after it was logged once. */
const LOG_WINDOW_MS = 30_000

/** The first character no tenant id may start with, so a reserved name cannot be a real tenant's. */
const RESERVED = '~'

/**
 * Names the caller of a request without ever refusing it.
 *
 * It verifies the credential it reads, by the same steps the guards take, and answers `undefined` for
 * a request that has none or whose credential does not authenticate, so the limiter falls back to the
 * client address. It never throws, reads each request once and attaches nothing to it.
 *
 * @remarks
 * The host's limiter runs before the route's guards, so a service-key request is read twice: here and
 * again by `ApiKeyGuard`. That is two store reads and two digests per request, and no more.
 */
@PinnedAll()
@Injectable()
export class AuthRateLimitIdentity {
  private readonly logger = new Logger(AuthRateLimitIdentity.name)
  private readonly planes: ReadonlySet<AuthRateLimitPlane>
  private readonly resolved = new WeakMap<object, Promise<AuthRateLimitSubject | undefined>>()
  private readonly lastLogged = new Map<string, number>()

  constructor(
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions,
    @Inject(TokenDeliveryService) private readonly delivery: TokenDeliveryService,
    @Inject(AuthTokenVerifierService) private readonly tokens: AuthTokenVerifierService,
    @Optional() @Inject(ApiKeyVerifierService) private readonly keys?: ApiKeyVerifierService,
    @Optional() @Inject(BYMAX_AUTH_RATE_LIMIT_PLANES) planes?: readonly AuthRateLimitPlane[]
  ) {
    this.planes = new Set(planes ?? ALL_PLANES)
  }

  /**
   * Names the caller of a request.
   *
   * @param request - The framework's request object.
   * @returns The subject, or `undefined` for an anonymous request, a credential that does not
   * authenticate, a tenant the library reserves, or a store that could not answer.
   */
  async identify(request: unknown): Promise<AuthRateLimitSubject | undefined> {
    if (typeof request !== 'object' || request === null) return undefined
    let answer = this.resolved.get(request)
    if (answer === undefined) {
      answer = this.settle(request)
      this.resolved.set(request, answer)
    }
    return checked(await pinned(answer))
  }

  /** Resolves once, turning any failure into the anonymous answer after logging it. */
  private async settle(request: object): Promise<AuthRateLimitSubject | undefined> {
    try {
      return checked(await pinned(this.resolve(request)))
    } catch {
      this.logOnce('unavailable')
      return undefined
    }
  }

  private async resolve(request: object): Promise<AuthRateLimitSubject | undefined> {
    const keyHeader = this.keyHeader(request)
    if (keyHeader.present) {
      // A key that does not authenticate is no reason to hide a dashboard or platform credential the
      // guards would accept on a route that does not read the key header.
      const named = await pinned(this.byKey(keyHeader.value))
      if (named !== null) return checked(named)
    }
    if (this.planes.has('dashboard')) {
      const found = await pinned(this.byToken(request, 'dashboard'))
      if (found !== undefined) return checked(found)
    }
    if (this.planes.has('platform')) return checked(await pinned(this.byToken(request, 'platform')))
    return undefined
  }

  /** The value under the configured key header, when service keys are on and the plane is enabled. */
  private keyHeader(request: object): { present: false } | { present: true; value: unknown } {
    const { enabled, header } = this.options.apiKeys
    const headers = (request as { headers?: unknown }).headers
    if (!enabled || !this.planes.has('api-key') || this.keys === undefined)
      return { present: false }
    if (typeof headers !== 'object' || headers === null || !hasOwn(headers, header)) {
      return { present: false }
    }
    return { present: true, value: Reflect.get(headers, header) }
  }

  /** The key's subject, `undefined` when it cannot be named, or `null` when the header names no key. */
  private async byKey(header: unknown): Promise<AuthRateLimitSubject | undefined | null> {
    const inspected = await pinned((this.keys as ApiKeyVerifierService).identityOf(header))
    if (inspected === null) return null
    return checked(
      this.subjectOf(
        inspected.tenantId ?? AUTH_RATE_LIMIT_API_KEY_TENANT,
        inspected.keyId,
        inspected.tenantId !== null
      )
    )
  }

  private async byToken(
    request: object,
    plane: 'dashboard' | 'platform'
  ): Promise<AuthRateLimitSubject | undefined> {
    const token =
      plane === 'dashboard'
        ? this.delivery.extractAccessToken(request as never)
        : this.delivery.extractPlatformAccessToken(request as never)
    if (token === undefined || token === '') return undefined
    try {
      const verified = await pinned(
        this.tokens.verifyAccessToken(token, {
          plane,
          requireMfa: false,
          checkStatus: false,
          ...(plane === 'dashboard' ? { request: bindingRequest(request) } : {})
        })
      )
      if (verified.plane === 'platform') {
        return checked({
          tenantId: AUTH_RATE_LIMIT_PLATFORM_TENANT,
          subjectId: verified.payload.sub
        })
      }
      return checked(this.subjectOf(verified.payload.tenantId, verified.payload.sub, true))
    } catch (error) {
      if (this.isRefusal(error)) return undefined
      throw error
    }
  }

  /** A subject, or `undefined` and one log line when a real tenant id starts with the reserved character. */
  private subjectOf(
    tenantId: string,
    subjectId: string,
    real: boolean
  ): AuthRateLimitSubject | undefined {
    if (real && tenantId.startsWith(RESERVED)) {
      this.logOnce('reserved_tenant')
      return undefined
    }
    return { tenantId, subjectId }
  }

  /** Whether the verifier said "this credential is not valid", as against "I could not tell". */
  private isRefusal(error: unknown): boolean {
    if (!(error instanceof AuthException)) return false
    const body = error.getResponse() as { error: { code: unknown } }
    return body.error.code !== AUTH_ERROR_CODES.INTERNAL && !isServiceUnavailable(error)
  }

  /** Logs `reason` at most once per window. The fault itself is never written: it can name a host. */
  private logOnce(reason: 'unavailable' | 'reserved_tenant'): void {
    const now = Date.now()
    const last = this.lastLogged.get(reason)
    if (last !== undefined && now - last < LOG_WINDOW_MS) return
    this.lastLogged.set(reason, now)
    logEvent(this.logger, 'AUTH_RATE_LIMIT_IDENTITY_UNAVAILABLE', { reason })
  }
}

/** Reads an own property of a request-shaped value; `undefined` for anything else. */
function ownValue(holder: unknown, name: string): unknown {
  if (typeof holder !== 'object' || holder === null || !hasOwn(holder, name)) return undefined
  return Reflect.get(holder, name)
}

/**
 * The part of a request the tenant binding reads, with the TCP peer where the verifier looks for it.
 *
 * An HTTP request keeps its peer on `socket`, not on the request, so handing the request over whole
 * leaves the binding unable to tell a trusted proxy from a client and it reads the proxy's own host.
 */
function bindingRequest(request: object): HandshakeLike {
  const headers = Reflect.get(request, 'headers') as unknown
  const socket = Reflect.get(request, 'socket') as unknown
  const url = text(Reflect.get(request, 'url'))
  const peer =
    typeof socket === 'object' && socket !== null
      ? text(Reflect.get(socket, 'remoteAddress'))
      : undefined
  return {
    headers:
      typeof headers === 'object' && headers !== null ? (headers as HandshakeLike['headers']) : {},
    ...(url === undefined ? {} : { url }),
    ...(peer === undefined ? {} : { remoteAddress: peer })
  }
}

/** A non-empty string, or `undefined`. */
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * Reads who a request belongs to from what the guards already attached, with no store read.
 *
 * @remarks
 * It verifies nothing: call it only after `ApiKeyGuard`, `JwtAuthGuard` or `JwtPlatformGuard` has
 * run. Before them, or on an anonymous route, it answers `undefined`. A tenant that starts with the
 * reserved `~` is refused, as `AuthRateLimitIdentity.identify` refuses it.
 *
 * @param request - The framework's request object.
 * @returns The subject, or `undefined` when no guard attached a caller.
 */
export function readAuthenticatedRateLimitSubject(
  request: unknown
): AuthRateLimitSubject | undefined {
  const key = ownValue(request, 'apiKey')
  if (key !== undefined && key !== null) {
    const id = text(ownValue(key, 'id'))
    const tenant = ownValue(key, 'tenantId')
    if (id === undefined) return undefined
    if (tenant === null || tenant === undefined) {
      return { tenantId: AUTH_RATE_LIMIT_API_KEY_TENANT, subjectId: id }
    }
    const owner = text(tenant)
    return owner === undefined || owner.startsWith(RESERVED)
      ? undefined
      : { tenantId: owner, subjectId: id }
  }
  const user = ownValue(request, 'user')
  const sub = text(ownValue(user, 'sub'))
  if (sub === undefined) return undefined
  if (ownValue(user, 'type') === 'platform') {
    return { tenantId: AUTH_RATE_LIMIT_PLATFORM_TENANT, subjectId: sub }
  }
  const tenant = text(ownValue(user, 'tenantId'))
  return tenant === undefined || tenant.startsWith(RESERVED)
    ? undefined
    : { tenantId: tenant, subjectId: sub }
}
