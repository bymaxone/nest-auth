/**
 * @fileoverview The route through which a signed-in caller reads the address change they have pending.
 *
 * @layer Controller
 */

import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  UseGuards,
  UseInterceptors,
  UsePipes
} from '@nestjs/common'

import type { PendingEmailChange } from '../../shared/types/pending-email-change.types'
import { AUTH_THROTTLE_CONFIGS } from '../constants/throttle-configs'
import { AuthRateLimit } from '../decorators/auth-rate-limit.decorator'
import { CurrentUser } from '../decorators/current-user.decorator'
import { Throttle } from '../decorators/throttle.decorator'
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
import { Pinned, pinned } from '../utils/settle'

/**
 * Controller for reading the caller's pending address change.
 *
 * One endpoint, `GET /email/change`, mounted with the rest of the address-change flow
 * (`controllers.emailChange`). It lives apart from `EmailChangeController`, which holds the actions,
 * so a read cannot be mistaken for one.
 *
 * @remarks
 * Route prefix (`/email`) is relative — the consuming application applies a global prefix.
 *
 * @layer Controller
 */
@UseInterceptors(NoStoreInterceptor, RequestDeadlineInterceptor)
@Controller('email')
@UseGuards(RequestEncodingGuard, TrustedOriginGuard, AuthRateLimitGuard)
@UsePipes(createAuthValidationPipe())
export class EmailChangePendingController {
  constructor(
    @Inject(EmailChangeService) private readonly emailChangeService: EmailChangeService
  ) {}

  /**
   * Reads the address change the authenticated caller has pending.
   *
   * The account comes from the verified JWT; no parameter names another one. Nothing pending is
   * an answer, not an error: `{ pending: null }`.
   *
   * @param user - Verified JWT payload from the access token.
   * @returns The pending change, or `null`.
   */
  @UseGuards(JwtAuthGuard, UserStatusGuard)
  @Throttle(AUTH_THROTTLE_CONFIGS.emailChangePending)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.emailChangePending)
  @HttpCode(HttpStatus.OK)
  @Get('change')
  @Pinned()
  async read(@CurrentUser() user: DashboardJwtPayload): Promise<{
    pending: PendingEmailChange | null
  }> {
    return { pending: await pinned(this.emailChangeService.getPending(user.sub, user.tenantId)) }
  }
}
