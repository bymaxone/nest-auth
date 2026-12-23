/**
 * @fileoverview The gates a proved password still has to pass, each recorded before it refuses.
 *
 * @layer Utility
 */

import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { HookContext } from '../interfaces/auth-hooks.interface'
import type { AuthUser } from '../interfaces/user-repository.interface'
import { assertNotBlocked } from './assert-not-blocked'
import type { LoginFailureReporter } from './login-failure'
import { pinned } from './settle'

/**
 * Refuses a blocked account, then an unverified one when verification is required. The refusal is
 * recorded first and awaited, so the same path serves best-effort and required mode.
 *
 * @throws {AuthException} The blocked-status code, or `EMAIL_NOT_VERIFIED`.
 */
export async function assertMayLogin(
  failures: LoginFailureReporter,
  options: Pick<ResolvedOptions, 'blockedStatuses' | 'emailVerification'>,
  user: AuthUser,
  tenantId: string,
  email: string,
  context: HookContext
): Promise<void> {
  const refuse = (reason: 'account_blocked' | 'email_not_verified'): Promise<void> =>
    pinned(failures.emit({ email, tenantId, userId: user.id, reason }, context))
  try {
    assertNotBlocked(user.status, options.blockedStatuses)
  } catch (err: unknown) {
    await pinned(refuse('account_blocked'))
    throw err
  }
  if (options.emailVerification.required && !user.emailVerified) {
    await pinned(refuse('email_not_verified'))
    throw new AuthException(AUTH_ERROR_CODES.EMAIL_NOT_VERIFIED)
  }
}
