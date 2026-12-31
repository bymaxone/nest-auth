/**
 * @fileoverview The write path for the first password of an account: the order of its refusals, the
 * proof it asks for and the conditional store.
 *
 * @layer Service
 */

import { Inject, Injectable, Logger, Optional } from '@nestjs/common'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import type { SetPasswordDto } from '../dto/set-password.dto'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import type { IEmailProvider } from '../interfaces/email-provider.interface'
import type { IUserRepository } from '../interfaces/user-repository.interface'
import { AuthRedisService } from '../redis/auth-redis.service'
import { hasPassword, passwordHashOrNull } from '../utils/has-password'
import {
  afterPasswordWritten,
  resolveCurrentSession,
  type PasswordEffects
} from '../utils/password-effects'
import type { AccountEventClient } from '../utils/record-account-event'
import { pinned, PinnedAll } from '../utils/settle'
import { AuthEventsRecorder } from './auth-events.recorder'
import { PasswordService } from './password.service'
import { ReauthenticationService } from './reauthentication.service'
import { SessionService } from './session.service'

/**
 * Stores the first password of an account that has none.
 *
 * The side effects that follow a stored password are the ones of a password change, shared with
 * the password change through `afterPasswordWritten`.
 *
 * @layer Service
 */
@Injectable()
@PinnedAll()
export class PasswordSetService {
  private readonly logger = new Logger(PasswordSetService.name)

  constructor(
    @Inject(GUARDED_USER_REPOSITORY) private readonly userRepo: IUserRepository,
    @Inject(BYMAX_AUTH_EMAIL_PROVIDER)
    @Optional()
    private readonly emailProvider: IEmailProvider | null,
    @Inject(BYMAX_AUTH_HOOKS) @Optional() private readonly hooks: IAuthHooks | null,
    @Inject(PasswordService) private readonly passwordService: PasswordService,
    @Inject(AuthRedisService) private readonly redis: AuthRedisService,
    @Inject(SessionService) private readonly sessionService: SessionService,
    @Inject(ReauthenticationService) private readonly reauthentication: ReauthenticationService,
    @Inject(AuthEventsRecorder)
    @Optional()
    private readonly events: AuthEventsRecorder | null = null
  ) {}

  /**
   * Stores the FIRST password of an account that has none, so it can sign in with an address and a
   * password as well as through its provider.
   *
   * The order is part of the contract. The port method is checked before the account is read, so a
   * host without it answers the same 501 whatever the account. An account that already has a password
   * is refused before any proof is asked for: the answer reveals nothing the caller's own account
   * view does not, and a caller who cannot set a password has no use for the re-proof. The proof is
   * the recent real sign-in of the caller's own session, because there is no password to re-prove
   * and a session alone is what a stolen token carries. The write is a compare-and-set, so a
   * password stored by another writer after the read is never overwritten.
   *
   * @param userId - The authenticated account, taken from the verified token.
   * @param tenantId - The tenant of that token.
   * @param sid - The caller's session id, from its token; the recent-sign-in mark is bound to it.
   * @param dto - The validated new password.
   * @param currentRefreshToken - The caller's raw refresh token, when the request carried one.
   * @param client - The caller's address and agent.
   * @throws {@link AuthException} `FEATURE_NOT_CONFIGURED` when the host's repository has no
   *   `setPasswordIfAbsent`; `PASSWORD_ALREADY_SET` when the account has a password or another
   *   writer stored one first; `REAUTHENTICATION_REQUIRED` without a recent real sign-in;
   *   `PASSWORD_COMPROMISED` when the breach checker refuses the password.
   */
  async setPassword(
    userId: string,
    tenantId: string,
    sid: string | undefined,
    dto: SetPasswordDto,
    currentRefreshToken?: string,
    client?: AccountEventClient
  ): Promise<void> {
    const setIfAbsent = this.userRepo.setPasswordIfAbsent?.bind(this.userRepo)
    if (setIfAbsent === undefined) {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    }
    const user = await pinned(this.userRepo.findById({ id: userId, tenantId }))
    if (!user) throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    if (hasPassword(user)) throw new AuthException(AUTH_ERROR_CODES.PASSWORD_ALREADY_SET)

    await pinned(
      this.reauthentication.assertReauthenticated(
        'dashboard',
        userId,
        passwordHashOrNull(user),
        undefined,
        tenantId,
        sid
      )
    )
    const keptHash = await pinned(
      resolveCurrentSession(this.sessionService, userId, user.tenantId, currentRefreshToken)
    )

    await pinned(this.passwordService.assertAcceptable(dto.newPassword, 'newPassword'))
    const passwordHash = await pinned(this.passwordService.hash(dto.newPassword))
    const stored = await pinned(setIfAbsent({ id: userId, tenantId, passwordHash }))
    // Another writer stored a password after the read: nothing changed, so nothing is swept, said or recorded.
    if (!stored) throw new AuthException(AUTH_ERROR_CODES.PASSWORD_ALREADY_SET)

    await pinned(afterPasswordWritten(this.effects(), user, keptHash, client))
  }

  /** What the shared side effects read from this service. */
  private effects(): PasswordEffects {
    return {
      redis: this.redis,
      hooks: this.hooks,
      logger: this.logger,
      events: this.events,
      sessions: this.sessionService,
      emailProvider: this.emailProvider,
      userRepo: this.userRepo
    }
  }
}
