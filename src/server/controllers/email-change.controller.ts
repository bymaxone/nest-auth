import {
  Inject,
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
  UsePipes
} from '@nestjs/common'
import type { Request, Response } from 'express'

import type { PendingEmailChange } from '../../shared/types/pending-email-change.types'
import { AUTH_THROTTLE_CONFIGS } from '../constants/throttle-configs'
import { AuthRateLimit } from '../decorators/auth-rate-limit.decorator'
import { CurrentUser } from '../decorators/current-user.decorator'
import { Public } from '../decorators/public.decorator'
import { RequestEncoding } from '../decorators/request-encoding.decorator'
import { Throttle } from '../decorators/throttle.decorator'
import { ChangeEmailDto } from '../dto/change-email.dto'
import { ConfirmEmailChangeDto } from '../dto/confirm-email-change.dto'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { JwtAuthGuard } from '../guards/jwt-auth.guard'
import { RequestEncodingGuard } from '../guards/request-encoding.guard'
import { TrustedOriginGuard } from '../guards/trusted-origin.guard'
import { UserStatusGuard } from '../guards/user-status.guard'
import { NoStoreInterceptor } from '../interceptors/no-store.interceptor'
import { RequestDeadlineInterceptor } from '../interceptors/request-deadline.interceptor'
import type { DashboardJwtPayload } from '../interfaces/jwt-payload.interface'
import { createAuthValidationPipe } from '../pipes/auth-validation.pipe'
import { EmailChangeService } from '../services/email-change.service'
import { dashboardHookContext } from '../utils/request-hook-context'
import { setRetryAfterHeader } from '../utils/retry-after-header'
import { createEmptyHookContext } from '../utils/sanitize-headers'
import { Pinned, pinned } from '../utils/settle'

// ---------------------------------------------------------------------------
// EmailChangeController
// ---------------------------------------------------------------------------

/**
 * Controller for changing the address on an account.
 *
 * Four endpoints, and the split is the security property:
 *
 * - `POST /email/change`         — authenticated, re-proves the password, mails a token to
 *   the **new** address. Nothing about the account changes here.
 * - `POST /email/change/confirm` — public, consumes that token. Public because the person
 *   holding it is proving control of a mailbox, not of a session — requiring a login here
 *   would break the case the flow exists to serve, where someone confirms from the device
 *   their new mail is on.
 * - `DELETE /email/change`       — authenticated, withdraws the pending change.
 * - `POST /email/change/resend`  — authenticated, mails the pending change again with a new token.
 *
 * @remarks
 * Route prefix (`/email`) is relative — the consuming application applies a global prefix
 * (e.g. `/auth`) via `RouterModule` or `setGlobalPrefix`.
 *
 * @layer Controller
 */
@UseInterceptors(NoStoreInterceptor, RequestDeadlineInterceptor)
@Controller('email')
@UseGuards(RequestEncodingGuard, TrustedOriginGuard, AuthRateLimitGuard)
@UsePipes(createAuthValidationPipe())
export class EmailChangeController {
  constructor(
    @Inject(EmailChangeService) private readonly emailChangeService: EmailChangeService
  ) {}

  // ---------------------------------------------------------------------------
  // POST /email/change
  // ---------------------------------------------------------------------------

  /**
   * Requests an address change for the authenticated caller.
   *
   * The account comes from the verified JWT — never from the body. A payload that could name
   * a user would let anyone holding any session move any account's recovery address.
   *
   * Answers `204` and nothing else: whether a verification went out is not something the
   * response should carry, because the failure modes it would describe (the address is taken,
   * the password was wrong) are already reported as errors, and anything beyond that would be
   * describing the state of an account to whoever is holding its token.
   *
   * @param dto - The new address and the current password.
   * @param user - Verified JWT payload from the access token.
   */
  // `UserStatusGuard` alongside the JWT guard, for the same reason minting an invitation
  // carries it: a suspended account holding a live access token must not be able to move the
  // credential its recovery depends on.
  @UseGuards(JwtAuthGuard, UserStatusGuard)
  @Throttle(AUTH_THROTTLE_CONFIGS.emailChangeRequest)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.emailChangeRequest)
  @HttpCode(HttpStatus.NO_CONTENT)
  @Post('change')
  @Pinned()
  async requestChange(
    @Body() dto: ChangeEmailDto,
    @CurrentUser() user: DashboardJwtPayload,
    @Req() req: Request
  ): Promise<void> {
    await pinned(
      this.emailChangeService.requestChange(
        user.sub,
        user.tenantId,
        dto,
        dashboardHookContext(req, user)
      )
    )
  }

  // ---------------------------------------------------------------------------
  // POST /email/change/confirm
  // ---------------------------------------------------------------------------

  /**
   * Confirms an address change with the token mailed to the new address.
   *
   * Public and rate-limited. Guessing is bounded by the token being 256 bits of entropy
   * looked up by its SHA-256 — a wrong value reveals nothing and reaches no record.
   *
   * @param dto - The single-use token.
   */
  @Public()
  @Throttle(AUTH_THROTTLE_CONFIGS.emailChangeConfirm)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.emailChangeConfirm)
  @HttpCode(HttpStatus.NO_CONTENT)
  @Post('change/confirm')
  @Pinned()
  async confirmChange(@Body() dto: ConfirmEmailChangeDto): Promise<void> {
    await pinned(this.emailChangeService.confirmChange(dto, createEmptyHookContext()))
  }

  // ---------------------------------------------------------------------------
  // DELETE /email/change
  // ---------------------------------------------------------------------------

  /**
   * Withdraws the address change the authenticated caller has pending.
   *
   * Answers `204` whether or not one was pending, so the route says nothing about the account's
   * state that `GET /email/change` does not already say to the same caller.
   *
   * @param user - Verified JWT payload from the access token.
   */
  @UseGuards(JwtAuthGuard, UserStatusGuard)
  @Throttle(AUTH_THROTTLE_CONFIGS.emailChangeCancel)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.emailChangeCancel)
  @HttpCode(HttpStatus.NO_CONTENT)
  @Delete('change')
  @Pinned()
  async cancelChange(@CurrentUser() user: DashboardJwtPayload, @Req() req: Request): Promise<void> {
    await pinned(
      this.emailChangeService.cancel(user.sub, user.tenantId, dashboardHookContext(req, user))
    )
  }

  // ---------------------------------------------------------------------------
  // POST /email/change/resend
  // ---------------------------------------------------------------------------

  /**
   * Mails the pending change again, to the same address, with a new token.
   *
   * Throttled like `resend-verification`, and refused with `429` and `Retry-After` inside the
   * service's own interval and after its fifth mail.
   *
   * @param user - Verified JWT payload from the access token.
   * @returns The pending change as it now stands.
   */
  @UseGuards(JwtAuthGuard, UserStatusGuard)
  @Throttle(AUTH_THROTTLE_CONFIGS.resendVerification)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.resendVerification)
  @RequestEncoding('when-body')
  @HttpCode(HttpStatus.OK)
  @Post('change/resend')
  @Pinned()
  async resendChange(
    @CurrentUser() user: DashboardJwtPayload,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<{ pending: PendingEmailChange }> {
    try {
      const pending = await pinned(
        this.emailChangeService.resend(user.sub, user.tenantId, dashboardHookContext(req, user))
      )
      return { pending }
    } catch (error: unknown) {
      setRetryAfterHeader(res, error)
      throw error
    }
  }
}
