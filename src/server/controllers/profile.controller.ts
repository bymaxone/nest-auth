/**
 * @fileoverview The route through which a signed-in caller changes their own display name.
 *
 * @layer Controller
 */

import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Patch,
  Req,
  UseGuards,
  UseInterceptors,
  UsePipes
} from '@nestjs/common'
import type { Request } from 'express'

import { AUTH_THROTTLE_CONFIGS } from '../constants/throttle-configs'
import { AuthRateLimit } from '../decorators/auth-rate-limit.decorator'
import { CurrentUser } from '../decorators/current-user.decorator'
import { Throttle } from '../decorators/throttle.decorator'
import { UpdateProfileDto } from '../dto/update-profile.dto'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { JwtAuthGuard } from '../guards/jwt-auth.guard'
import { RequestEncodingGuard } from '../guards/request-encoding.guard'
import { TrustedOriginGuard } from '../guards/trusted-origin.guard'
import { UserStatusGuard } from '../guards/user-status.guard'
import { NoStoreInterceptor } from '../interceptors/no-store.interceptor'
import { RequestDeadlineInterceptor } from '../interceptors/request-deadline.interceptor'
import type { DashboardJwtPayload } from '../interfaces/jwt-payload.interface'
import type { SafeAuthUser } from '../interfaces/user-repository.interface'
import { createAuthValidationPipe } from '../pipes/auth-validation.pipe'
import { ProfileService } from '../services/profile.service'
import { dashboardHookContext } from '../utils/request-hook-context'
import { Pinned, pinned } from '../utils/settle'

/**
 * Controller for the caller's own profile.
 *
 * One endpoint, `PATCH /me`, mounted only when `controllers.profile` is on. It lives apart from
 * `AuthController` because that controller cannot be switched off per route.
 *
 * @remarks
 * Route prefix is relative — the consuming application applies a global prefix (e.g. `/auth`).
 *
 * @layer Controller
 */
@UseInterceptors(NoStoreInterceptor, RequestDeadlineInterceptor)
@Controller()
@UseGuards(RequestEncodingGuard, TrustedOriginGuard, AuthRateLimitGuard)
@UsePipes(createAuthValidationPipe())
export class ProfileController {
  constructor(@Inject(ProfileService) private readonly profile: ProfileService) {}

  /**
   * Changes the authenticated caller's display name.
   *
   * The account comes from the verified JWT, never from the body. `UserStatusGuard` rides with the
   * JWT guard so a suspended account holding a live token cannot rewrite its own record.
   *
   * @param dto - The new name.
   * @param user - Verified JWT payload from the access token.
   * @param req - The request, for the hook context.
   * @returns The same body as `GET me`.
   */
  @UseGuards(JwtAuthGuard, UserStatusGuard)
  @Throttle(AUTH_THROTTLE_CONFIGS.profileUpdate)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.profileUpdate)
  @HttpCode(HttpStatus.OK)
  @Patch('me')
  @Pinned()
  async update(
    @Body() dto: UpdateProfileDto,
    @CurrentUser() user: DashboardJwtPayload,
    @Req() req: Request
  ): Promise<SafeAuthUser> {
    return await pinned(
      this.profile.updateProfile(user.sub, user.tenantId, dto, dashboardHookContext(req, user))
    )
  }
}
