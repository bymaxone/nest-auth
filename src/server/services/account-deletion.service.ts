/**
 * @fileoverview Deleting an account at its owner's request: re-proof, the host's consent, then the
 * memberships, the sessions, the library's own records and the row, in that order.
 *
 * @layer Service
 */

import { Inject, Injectable, Logger, Optional } from '@nestjs/common'
import type { OnModuleInit } from '@nestjs/common'

import type { AccountDeletionStatus } from '../../shared/types/account-deletion.types'
import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { otpRecordSubject } from '../constants/tenant-email-subjects'
import { hmacSha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { HookContext, IAuthHooks } from '../interfaces/auth-hooks.interface'
import type { DashboardJwtPayload } from '../interfaces/jwt-payload.interface'
import type { AuthUser, IUserRepository } from '../interfaces/user-repository.interface'
import { logEvent, logStore } from '../observability/log-event'
import { AuthRedisService } from '../redis/auth-redis.service'
import { toSafeUser } from '../utils/mfa-safe-user'
import { normalizeEmail } from '../utils/normalize-email'
import { runDetached } from '../utils/run-detached'
import { revokeEverySession } from '../utils/session-revocation'
import { checked, pinned, PinnedAll } from '../utils/settle'
import { raiseFirst, settleWrites } from '../utils/settle-writes'
import { AccountStatusService } from './account-status.service'
import { MembershipService } from './membership.service'
import { MfaService } from './mfa.service'
import { OtpService } from './otp.service'
import { ReauthenticationService } from './reauthentication.service'

/** The caller, from the verified access token: never from the body. */
export type AccountDeletionCaller = Pick<DashboardJwtPayload, 'sub' | 'tenantId' | 'sid'>

/**
 * Deletes the caller's own account.
 *
 * The steps run in a fixed order, and each refusal stops the ones after it:
 *
 * 1. The caller re-proves who they are: the password, or a recent sign-in for an account with none.
 * 2. The host's `beforeAccountDeletion` may refuse.
 * 3. Every workspace membership is removed; the only owner of a workspace is refused with
 *    `auth.last_owner` and nothing is removed.
 * 4. Every session is revoked and the token epoch advanced, which ends every access token already
 *    issued. A revocation that fails aborts the deletion: the row is never removed while a session
 *    of it may still be live.
 * 5. The library's own records of the account are dropped: a pending MFA enrolment, the one-time
 *    codes of a pending email verification or password reset, and the cached account status.
 * 6. `IUserRepository.delete` removes or anonymises the row, and the cached account status is
 *    dropped again, since a status read between step 5 and the removal fills it anew.
 * 7. `afterAccountDeletion` is told, without being awaited.
 *
 * Steps 3 to 5 can run again without harm: a retry finds no membership left to remove and drops
 * records that are already gone. Step 4 advances the token epoch and announces
 * `onSessionsRevoked` on every run, so a retry does both again. A deletion that failed after step 4
 * completes on a retry, but not with the same access token, since step 4 ended it; the caller
 * signs in again first.
 */
@PinnedAll()
@Injectable()
export class AccountDeletionService implements OnModuleInit {
  private readonly logger = new Logger(AccountDeletionService.name)

  constructor(
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions,
    @Inject(GUARDED_USER_REPOSITORY) private readonly userRepo: IUserRepository,
    @Inject(AuthRedisService) private readonly redis: AuthRedisService,
    @Inject(ReauthenticationService) private readonly reauthentication: ReauthenticationService,
    @Inject(AccountStatusService) private readonly accountStatus: AccountStatusService,
    @Inject(OtpService) private readonly otp: OtpService,
    @Inject(BYMAX_AUTH_HOOKS) @Optional() private readonly hooks: IAuthHooks | null,
    @Optional() @Inject(MembershipService) private readonly memberships?: MembershipService,
    // Registered only when MFA is on; with it off no enrolment is ever stored, so there is none to drop.
    @Optional() @Inject(MfaService) private readonly mfa?: MfaService
  ) {}

  /**
   * Refuses to boot when the route is enabled but the repository cannot delete.
   *
   * This service is registered only when `controllers.accountDeletion` is on, so its presence is
   * the route being enabled; failing here rather than at a user's first request is what keeps a
   * deployment from answering a deletion it cannot perform.
   *
   * @throws When the configured {@link IUserRepository} has no callable `delete`: absent, `null`,
   *   or any value that is not a function. A value that is merely not `undefined` would boot, and
   *   the optional call at the deletion step would then skip the removal and report success.
   */
  onModuleInit(): void {
    if (typeof this.userRepo.delete !== 'function') {
      throw new Error(
        'BymaxAuthModule: controllers.accountDeletion is enabled but the configured user ' +
          'repository implements no delete.'
      )
    }
  }

  /**
   * Deletes the caller's account.
   *
   * @param caller - The verified token's subject, tenant and session.
   * @param password - The password the caller submitted, if any.
   * @param context - Request metadata for the hooks.
   * @throws {AuthException} `auth.token_invalid` when the account no longer exists,
   *   `auth.invalid_credentials`, `auth.account_locked` or `auth.reauthentication_required` when
   *   the re-proof fails, `auth.forbidden` when `beforeAccountDeletion` refuses, and
   *   `auth.last_owner` while the account is the only owner of a workspace.
   */
  async deleteAccount(
    caller: AccountDeletionCaller,
    password: string | undefined,
    context: HookContext
  ): Promise<void> {
    const ref = { id: caller.sub, tenantId: caller.tenantId }
    const user = await pinned(this.userRepo.findById(ref))
    if (user === null) throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    await pinned(
      this.reauthentication.assertReauthenticated(
        'dashboard',
        user.id,
        user.passwordHash,
        password,
        ref.tenantId,
        caller.sid
      )
    )
    await pinned(this.assertAllowed(user, context))

    await pinned(this.memberships?.removeAllForUser(ref.tenantId, user.id, user.id, context))
    await pinned(
      revokeEverySession(this.redis, this.hooks, this.logger, {
        userId: user.id,
        tenantId: ref.tenantId,
        plane: 'dashboard',
        reason: 'account_deleted'
      })
    )
    await pinned(this.dropLibraryRecords(user, ref.tenantId))
    await pinned(this.userRepo.delete?.({ id: user.id, tenantId: ref.tenantId }))
    await pinned(this.dropCachedStatus(user.id, ref.tenantId))

    logEvent(this.logger, 'AUTH_ACCOUNT_DELETED', { tenantId: user.tenantId, userId: user.id })
    const after = this.hooks?.afterAccountDeletion?.bind(this.hooks)
    if (after !== undefined) {
      const account = { id: user.id, tenantId: ref.tenantId, email: user.email }
      runDetached(this.logger, () => after(account, context), 'afterAccountDeletion')
    }
  }

  /** Asks the host's `beforeAccountDeletion`; a refusal or a throw stops the deletion. */
  /**
   * Reads what a deletion would meet, for the account's own session: whether one is pending and
   * which workspaces the account solely owns, so a screen shows what blocks it before the user tries.
   *
   * Changes nothing and asks for no re-proof. No scheduled state exists yet, so the answer is
   * always `none` with no date and a grace period of `0`.
   *
   * @param caller - The session's account.
   * @returns The status, with at most 100 blocking workspaces.
   */
  async readStatus(caller: AccountDeletionCaller): Promise<AccountDeletionStatus> {
    const blockingWorkspaces =
      (await pinned(this.memberships?.soleOwnedBlocking(caller.tenantId, caller.sub))) ?? []
    return checked({ status: 'none', deleteAfter: null, graceDays: 0, blockingWorkspaces })
  }

  private async assertAllowed(user: AuthUser, context: HookContext): Promise<void> {
    const verdict = await pinned(this.hooks?.beforeAccountDeletion?.(toSafeUser(user), context))
    if (verdict !== undefined && !verdict.allowed) {
      throw new AuthException(AUTH_ERROR_CODES.FORBIDDEN, [
        { field: 'account', message: verdict.reason ?? 'Account deletion was refused' }
      ])
    }
  }

  /**
   * Drops what the library keeps about the account outside its sessions.
   *
   * The one-time codes are keyed by tenant and address, not by the account, which is why they are
   * dropped: a code left behind would still verify once the same address registers again. The
   * email-change and password-reset tokens are keyed by their own hash and name the account by id;
   * they cannot be listed per account, and they fail on their own once the row is gone.
   */
  private async dropLibraryRecords(user: AuthUser, tenantId: string): Promise<void> {
    const { hmacKey } = this.options
    // The codes are issued under the normalized address, whatever spelling the row stores.
    const address = hmacSha256(otpRecordSubject(tenantId, normalizeEmail(user.email)), hmacKey)
    const failures = await pinned(
      settleWrites([
        async (): Promise<void> => {
          await pinned(this.mfa?.discardSetup(user.id, tenantId))
        },
        (): Promise<void> => this.otp.invalidate('email_verification', address),
        (): Promise<void> => this.otp.invalidate('password_reset', address),
        (): Promise<void> => this.accountStatus.invalidate({ userId: user.id, tenantId })
      ])
    )
    raiseFirst(failures)
  }

  /**
   * Drops the cached account status once more, after the row is gone: a status read that ran
   * between the first invalidation and the removal would otherwise keep the deleted account's
   * tokens passing the status check until the cache expires. Best effort, since the account is
   * already deleted and a thrown error would report a failure for work that succeeded.
   */
  private async dropCachedStatus(userId: string, tenantId: string): Promise<void> {
    try {
      await pinned(this.accountStatus.invalidate({ userId, tenantId }))
    } catch (err: unknown) {
      logStore(this.logger, 'AUTH_STORE_FAILED', 'cache_invalidation', err)
    }
  }
}
