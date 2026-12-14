import {
  Inject,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
  UsePipes,
  UseInterceptors
} from '@nestjs/common'
import type { Request } from 'express'

import { AUTH_THROTTLE_CONFIGS } from '../constants/throttle-configs'
import { sha256 } from '../crypto/secure-token'
import { AuthRateLimit } from '../decorators/auth-rate-limit.decorator'
import { CurrentUser } from '../decorators/current-user.decorator'
import { RequestEncoding } from '../decorators/request-encoding.decorator'
import { Throttle } from '../decorators/throttle.decorator'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { JwtAuthGuard } from '../guards/jwt-auth.guard'
import { RequestEncodingGuard } from '../guards/request-encoding.guard'
import { TrustedOriginGuard } from '../guards/trusted-origin.guard'
import { UserStatusGuard } from '../guards/user-status.guard'
import { NoStoreInterceptor } from '../interceptors/no-store.interceptor'
import { RequestDeadlineInterceptor } from '../interceptors/request-deadline.interceptor'
import type { DashboardJwtPayload } from '../interfaces/jwt-payload.interface'
import { createAuthValidationPipe } from '../pipes/auth-validation.pipe'
import type { SessionInfo } from '../services/session.service'
import { SessionService } from '../services/session.service'
import { TokenDeliveryService } from '../services/token-delivery.service'
import { Pinned, pinned } from '../utils/settle'

// ---------------------------------------------------------------------------
// SessionController
// ---------------------------------------------------------------------------

/**
 * Session management controller for dashboard users.
 *
 * Exposes three endpoints for the authenticated user to inspect and revoke
 * their own active sessions:
 *
 * - `GET  /sessions`                — list all sessions, with the caller's session marked
 * - `POST /sessions/revoke-all`     — revoke all sessions except the caller's current session
 * - `DELETE /sessions/:id`          — revoke a single session by its FULL 64-character SHA-256
 *   session hash. The 8-character `id` on a listed session is a DISPLAY value and is refused
 *   here: a prefix is not unique by construction, so resolving one on a revocation could revoke
 *   a different session than the one the user clicked. This docblock promised the prefix worked
 *   until 1.4.4; it never did, and the refusal was indistinguishable from "already revoked".
 *
 * All endpoints require a valid JWT access token enforced by {@link JwtAuthGuard}.
 * Route prefix (`/sessions`) is relative — the consuming application applies
 * a global prefix (e.g. `/auth`) via `RouterModule` or `setGlobalPrefix`.
 *
 * @remarks
 * The bulk revocation is a POST because it READS a credential from the request body
 * under `tokenDelivery: 'bearer'`, and a body on DELETE is a payload OpenAPI 3.0.3
 * tells consumers to ignore. It used to be `DELETE /sessions/all`, which also had to
 * out-rank `DELETE /:id` in routing; on its own verb there is no such ambiguity to
 * reason about, and `revoke-all` cannot be mistaken for a session id.
 *
 * @layer Controller
 */
@UseInterceptors(NoStoreInterceptor, RequestDeadlineInterceptor)
@Controller('sessions')
// One decorator, in the order every other controller uses. Two stacked `@UseGuards` append
// via `extendArrayMetadata` and TypeScript applies decorators bottom-up, so the split form
// ran `[JwtAuthGuard, UserStatusGuard, TrustedOriginGuard, AuthRateLimitGuard]` — the inverse
// of the intent. `JwtAuthGuard` rejecting first meant a garbage `Authorization` header 401'd
// before `AuthRateLimitGuard` ever ran, so bad tokens were never metered: the route's limiter
// sat permanently at zero while every request still paid `verifyWithRotation` (one HMAC per
// configured secret, including every `previousSecrets` entry) and a Redis round trip.
@UseGuards(
  RequestEncodingGuard,
  TrustedOriginGuard,
  AuthRateLimitGuard,
  JwtAuthGuard,
  UserStatusGuard
)
@UsePipes(createAuthValidationPipe())
export class SessionController {
  constructor(
    @Inject(SessionService) private readonly sessionService: SessionService,
    @Inject(TokenDeliveryService) private readonly tokenDelivery: TokenDeliveryService
  ) {}

  // ---------------------------------------------------------------------------
  // GET /sessions
  // ---------------------------------------------------------------------------

  /**
   * Lists all active sessions for the authenticated user.
   *
   * Reads the `sess:{userId}` SET, fetches detail records for each session, and
   * marks the caller's session as `isCurrent: true`. Sessions with missing or stale
   * detail records are silently excluded and cleaned up asynchronously.
   *
   * @param user - Verified JWT payload from the access token.
   * @param req - Incoming request, read for the refresh token.
   * @returns Array of {@link SessionInfo} sorted newest-first.
   */
  @Throttle(AUTH_THROTTLE_CONFIGS.listSessions)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.listSessions)
  @Get()
  @Pinned()
  async listSessions(
    @CurrentUser() user: DashboardJwtPayload,
    @Req() req: Request
  ): Promise<SessionInfo[]> {
    const rawRefresh = this.tokenDelivery.extractRefreshToken(req)
    // Without a refresh token (a bearer client that sends none, or a refresh cookie whose path
    // does not cover this route) the `sid` of the access token names the session instead.
    const currentHash = rawRefresh ? sha256(rawRefresh) : undefined
    return await pinned(
      this.sessionService.listSessions({
        userId: user.sub,
        tenantId: user.tenantId,
        currentSessionHash: currentHash,
        currentSessionId: user.sid
      })
    )
  }

  // ---------------------------------------------------------------------------
  // POST /sessions/revoke-all
  // ---------------------------------------------------------------------------

  /**
   * Revokes all sessions for the authenticated user except the current one.
   *
   * Uses the refresh token from the request to determine which session to preserve.
   * Throws `SESSION_NOT_FOUND` if no refresh token is found — the current session
   * cannot be determined without it, and revoking all sessions (including the
   * caller's own) would force an immediate logout.
   *
   * **POST, not DELETE, and the method is load-bearing.** Under
   * `tokenDelivery: 'bearer'` the refresh token this handler needs arrives in the
   * request body, and OpenAPI 3.0.3 defers to RFC 7231: a payload on DELETE has no
   * defined semantics, so `requestBody` there **SHALL be ignored by consumers**. A
   * generated client therefore dropped the body and every call answered
   * `SESSION_NOT_FOUND` — an operation the document could not describe and a client
   * could not reach. POST is the method whose body semantics are defined, so the
   * contributed fragment describes what the server actually reads.
   *
   * @param user - Verified JWT payload from the access token.
   * @param req - Incoming request (used to extract the current session's refresh token).
   * @throws {@link AuthException} `SESSION_NOT_FOUND` when no refresh token is present in
   *   the request (current session cannot be determined without it).
   */
  @Throttle(AUTH_THROTTLE_CONFIGS.revokeAllSessions)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.revokeAllSessions)
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequestEncoding('unchecked')
  @Post('revoke-all')
  @Pinned()
  async revokeAllSessions(
    @CurrentUser() user: DashboardJwtPayload,
    @Req() req: Request
  ): Promise<void> {
    const rawRefresh = this.tokenDelivery.extractRefreshToken(req)

    if (!rawRefresh) {
      // Cannot determine the current session without a refresh token.
      // Refuse with SESSION_NOT_FOUND rather than REFRESH_TOKEN_INVALID to avoid
      // misleading clients into attempting a token refresh — this is a missing-cookie
      // condition, not a revoked/expired token condition.
      throw new AuthException(AUTH_ERROR_CODES.SESSION_NOT_FOUND)
    }

    const currentHash = sha256(rawRefresh)
    await pinned(
      this.sessionService.revokeAllExceptCurrent({
        userId: user.sub,
        tenantId: user.tenantId,
        currentSessionHash: currentHash
      })
    )
  }

  // ---------------------------------------------------------------------------
  // DELETE /sessions/:id
  // ---------------------------------------------------------------------------

  /**
   * Revokes a single session belonging to the authenticated user.
   *
   * The `:id` path parameter must be the full 64-character SHA-256 hex hash of
   * the session's refresh token (as returned in `sessionHash` by `GET /sessions`).
   * Ownership is enforced inside `SessionService.revokeSession` — a user cannot
   * revoke another user's session.
   *
   * @param user - Verified JWT payload from the access token.
   * @param id - Full SHA-256 session hash from the `sessionHash` field of `SessionInfo`.
   * @throws {@link AuthException} `VALIDATION` when the value is not 64 lowercase hex characters
   *   — which is what the 8-character display `id` is, so passing that is a caller error rather
   *   than a missing session.
   * @throws {@link AuthException} `SESSION_NOT_FOUND` when the hash is well formed but names no
   *   session belonging to this user.
   * @returns 204 No Content on success.
   */
  @Throttle(AUTH_THROTTLE_CONFIGS.revokeSession)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.revokeSession)
  @HttpCode(HttpStatus.NO_CONTENT)
  @Delete(':id')
  @Pinned()
  async revokeSession(
    @CurrentUser() user: DashboardJwtPayload,
    @Param('id') id: string
  ): Promise<void> {
    await pinned(
      this.sessionService.revokeOtherSession({
        userId: user.sub,
        tenantId: user.tenantId,
        sessionHash: id
      })
    )
  }
}
