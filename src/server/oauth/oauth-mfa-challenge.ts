/**
 * @fileoverview The MFA temp token an OAuth sign-in hands an account that has a second factor.
 * @layer oauth
 */

import type { Logger } from '@nestjs/common'

import type { OAuthMfaChallengeResult } from '../interfaces/auth-result.interface'
import type { AuthUser } from '../interfaces/user-repository.interface'
import { logEvent } from '../observability/log-event'
import type { TokenManagerService } from '../services/token-manager.service'
import { checked, pinned } from '../utils/settle'

/**
 * Issues the MFA temp token for an account that has a second factor.
 *
 * The flow proved control of the provider account, not the second factor, and a session with
 * `mfaVerified: false` is refused on every request by `MfaRequiredGuard`. So the temp token the
 * password login issues is issued here, and `/auth/mfa/challenge` produces the real session. The
 * challenge resolves the account tenant-scoped, so the tenant is bound here.
 *
 * @param deps - The token manager and the logger.
 * @param authUser - The account the flow resolved to.
 * @param epoch - The token epoch read before the account was.
 * @returns The challenge the controller plants in a cookie or surfaces in the body.
 */
export async function issueOAuthMfaChallenge(
  deps: { tokenManager: TokenManagerService; logger: Logger },
  authUser: AuthUser,
  epoch: number
): Promise<OAuthMfaChallengeResult> {
  const mfaTempToken = await pinned(
    deps.tokenManager.issueMfaTempToken(authUser.id, 'dashboard', epoch, authUser.tenantId)
  )
  logEvent(deps.logger, 'AUTH_LOGIN_MFA_CHALLENGED', {
    plane: 'dashboard',
    userId: authUser.id,
    tenantId: authUser.tenantId,
    via: 'oauth'
  })
  return checked({ mfaRequired: true, mfaTempToken })
}
