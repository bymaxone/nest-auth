/**
 * @fileoverview `InvitationRoleGuard`: lets a caller through to the routes that mint or withdraw an
 * invitation only when its role meets `invitations.requiredRole`.
 *
 * @layer Guard
 */

import { Inject, Injectable } from '@nestjs/common'
import type { CanActivate, ExecutionContext } from '@nestjs/common'

import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { assertRootIsStandard } from '../utils/object-prototype-guard'
import { attachedUser } from '../utils/request-attachments'
import { hasRole } from '../utils/roles.util'

/**
 * Holds the routes that mint or withdraw an invitation to `invitations.requiredRole`.
 *
 * Same judgement as {@link RolesGuard}: the caller's role must be the required one or include it
 * in `roles.hierarchy`. The role is read from the options at request time rather than from
 * `@Roles(...)` metadata, because it is configuration and a decorator argument is code.
 *
 * Passes every caller while the option is unset. Compose after `JwtAuthGuard`.
 *
 * This judges the token's claim only. `InvitationService` judges the account as it is now, so a
 * role lowered after the token was issued is refused there.
 *
 * @layer Guard
 */
@Injectable()
export class InvitationRoleGuard implements CanActivate {
  constructor(@Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions) {}

  canActivate(context: ExecutionContext): boolean {
    assertRootIsStandard()
    const required = this.options.invitations.requiredRole
    if (required === undefined) return true

    const role = attachedUser.of(context)?.role
    if (!role || !hasRole(role, required, this.options.roles.hierarchy)) {
      throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    }
    return true
  }
}
