/**
 * @fileoverview The route through which a signed-in caller deletes their own account.
 *
 * @layer Controller
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
  UseInterceptors,
  UsePipes
} from '@nestjs/common'
import type { Request, Response } from 'express'

import type { AccountDeletionStatus } from '../../shared/types/account-deletion.types'
import { AUTH_THROTTLE_CONFIGS } from '../constants/throttle-configs'
import { AuthRateLimit } from '../decorators/auth-rate-limit.decorator'
import { CurrentUser } from '../decorators/current-user.decorator'
import { Throttle } from '../decorators/throttle.decorator'
import { CancelAccountDeletionDto } from '../dto/cancel-account-deletion.dto'
import { DeleteAccountDto } from '../dto/delete-account.dto'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { JwtAuthGuard } from '../guards/jwt-auth.guard'
import { RequestEncodingGuard } from '../guards/request-encoding.guard'
import { TrustedOriginGuard } from '../guards/trusted-origin.guard'
import { UserStatusGuard } from '../guards/user-status.guard'
import { NoStoreInterceptor } from '../interceptors/no-store.interceptor'
import { RequestDeadlineInterceptor } from '../interceptors/request-deadline.interceptor'
import type { DashboardJwtPayload } from '../interfaces/jwt-payload.interface'
import { createAuthValidationPipe } from '../pipes/auth-validation.pipe'
import { AccountDeletionCancelService } from '../services/account-deletion-cancel.service'
import { AccountDeletionService } from '../services/account-deletion.service'
import { TokenDeliveryService } from '../services/token-delivery.service'
import { dashboardHookContext } from '../utils/request-hook-context'
import { Pinned, pinned } from '../utils/settle'

/**
 * `POST /account/delete` (`controllers.accountDeletion: true`).
 *
 * The account and its tenant come from the verified access token, never the body, so no caller can
 * name another account. Mounted under the consumer's route prefix like every other controller here.
 */
@UseInterceptors(NoStoreInterceptor, RequestDeadlineInterceptor)
@Controller('account')
@UseGuards(RequestEncodingGuard, TrustedOriginGuard, AuthRateLimitGuard)
@UsePipes(createAuthValidationPipe())
export class AccountDeletionController {
  constructor(
    @Inject(AccountDeletionService) private readonly deletion: AccountDeletionService,
    @Inject(TokenDeliveryService) private readonly tokenDelivery: TokenDeliveryService,
    @Inject(AccountDeletionCancelService)
    private readonly cancellation: AccountDeletionCancelService
  ) {}

  /**
   * Deletes the caller's account and clears its auth cookies. Answers `204`; with
   * `accountDeletion.graceDays` above 0 it schedules the deletion instead and answers `202` with
   * the date it falls due. The cookies are cleared either way: every session just ended.
   *
   * `UserStatusGuard` stands beside the JWT guard so a suspended account cannot delete itself out
   * from under the suspension.
   *
   * @param dto - The caller's proof, and what to do with each workspace the account solely owns.
   * @param user - Verified JWT payload from the access token.
   * @param req - Incoming request, for the hook context and the cookie domain.
   * @param res - Response object (passthrough — used to clear cookies).
   */
  @UseGuards(JwtAuthGuard, UserStatusGuard)
  @Throttle(AUTH_THROTTLE_CONFIGS.accountDeletion)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.accountDeletion)
  @HttpCode(HttpStatus.NO_CONTENT)
  @Post('delete')
  @Pinned()
  async deleteAccount(
    @Body() dto: DeleteAccountDto,
    @CurrentUser() user: DashboardJwtPayload,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<{ deleteAfter: string } | undefined> {
    const context = dashboardHookContext(req, user)
    // `@IsOptional()` lets a JSON `null` through; it means the same as leaving the field out.
    const workspaces = dto.workspaces ?? undefined
    const scheduled = await pinned(
      workspaces === undefined
        ? this.deletion.deleteAccount(user, dto.password, context)
        : this.deletion.deleteAccount(user, dto.password, context, workspaces)
    )
    this.tokenDelivery.clearAuthSession(res, req)
    if (scheduled === undefined) return undefined
    res.status(HttpStatus.ACCEPTED)
    return { deleteAfter: scheduled.deleteAfter.toISOString() }
  }

  /**
   * Withdraws a scheduled deletion on the account's own proof. Public: a scheduled account holds
   * no session. Answers `204`, and opens none. An account with nothing scheduled answers `204` too,
   * once the proof is right, and nothing changes.
   *
   * @param dto - The address, the password and, for an account with a second factor, its code.
   * @param req - Incoming request, for the tenant, the client address and the hook context.
   */
  @Throttle(AUTH_THROTTLE_CONFIGS.accountDeletionCancel)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.accountDeletionCancel)
  @HttpCode(HttpStatus.NO_CONTENT)
  @Post('delete/cancel')
  @Pinned()
  async cancelDeletion(@Body() dto: CancelAccountDeletionDto, @Req() req: Request): Promise<void> {
    await pinned(this.cancellation.cancel(dto, req))
  }

  /**
   * Reads what a deletion would meet: whether one is pending and the workspaces that block it.
   *
   * @param user - The session's account; nothing in the request names another.
   * @returns The status.
   */
  @UseGuards(JwtAuthGuard, UserStatusGuard)
  @Throttle(AUTH_THROTTLE_CONFIGS.accountDeletionStatus)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.accountDeletionStatus)
  @HttpCode(HttpStatus.OK)
  @Get('deletion')
  @Pinned()
  async readStatus(@CurrentUser() user: DashboardJwtPayload): Promise<AccountDeletionStatus> {
    return await pinned(this.deletion.readStatus(user))
  }
}
