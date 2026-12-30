/**
 * @fileoverview Deleting an account at its owner's request: re-proof, the host's consent, then the
 * memberships, the sessions, the library's own records and the row, in that order.
 *
 * @layer Service
 */

import { Inject, Injectable, Logger, Optional } from '@nestjs/common'
import type { OnModuleInit } from '@nestjs/common'

import type {
  AccountDeletionStatus,
  WorkspaceResolution
} from '../../shared/types/account-deletion.types'
import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { assertSchedulingPort } from '../config/account-deletion-options'
import type { ResolvedOptions } from '../config/resolved-options'
import { otpRecordSubject } from '../constants/tenant-email-subjects'
import { hmacSha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type {
  HookContext,
  IAuthHooks,
  SessionsRevokedEvent
} from '../interfaces/auth-hooks.interface'
import type { IEmailProvider } from '../interfaces/email-provider.interface'
import type { DashboardJwtPayload } from '../interfaces/jwt-payload.interface'
import type {
  AuthUser,
  IUserRepository,
  TenantScopedUserRef
} from '../interfaces/user-repository.interface'
import { logDelivery, logEvent, logStore } from '../observability/log-event'
import { AuthRedisService } from '../redis/auth-redis.service'
import { sendWithLocale } from '../utils/email-locale'
import { isDateSet } from '../utils/is-date-set'
import { toSafeUser } from '../utils/mfa-safe-user'
import { normalizeEmail } from '../utils/normalize-email'
import { runDetached } from '../utils/run-detached'
import { revokeEverySession } from '../utils/session-revocation'
import { checked, pinned, PinnedAll } from '../utils/settle'
import { raiseFirst, settleWrites } from '../utils/settle-writes'
import { assertResolutionsConsistent, judgeEntry, lastOwner } from './account-deletion-resolutions'
import { AccountStatusService } from './account-status.service'
import { AuthEventsRecorder } from './auth-events.recorder'
import { InvitationService } from './invitation.service'
import { MAX_PAGE_SIZE, MembershipService } from './membership.service'
import { MfaService } from './mfa.service'
import { OtpService } from './otp.service'
import { ReauthenticationService } from './reauthentication.service'
import { WorkspaceService } from './workspace.service'

/** What a scheduled deletion answers: when the account falls due. */
export interface AccountDeletionSchedule {
  /** The instant the deletion becomes final unless it is cancelled first. */
  deleteAfter: Date
}

/** Why {@link AccountDeletionService.finalizeDue} did or did not delete. */
export type FinalizeDueResult = 'deleted' | 'not_found' | 'not_scheduled' | 'not_due' | 'blocked'

/** What {@link AccountDeletionService.cancel} did: it cleared a scheduled date, or found none. */
export type CancelDeletionResult = 'cancelled' | 'not_scheduled'

const DAY_MS = 86_400_000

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
 *    codes of a pending email verification or password reset, the tenant's pending invitation
 *    addressed to the account's e-mail, and the cached account status.
 * 6. `IUserRepository.delete` removes or anonymises the row, and the cached account status is
 *    dropped again, since a status read between step 5 and the removal fills it anew.
 * 7. Every session is revoked once more, best effort: a failure only logs, and `onSessionsRevoked`
 *    runs a second time, so a sign-in that finished before the row went is ended too.
 * 8. `afterAccountDeletion` is told, without being awaited.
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
    @Optional() @Inject(MfaService) private readonly mfa?: MfaService,
    // Registered with the workspaces; without them an account owns none, so none needs resolving.
    @Optional() @Inject(WorkspaceService) private readonly workspaces?: WorkspaceService,
    // Last and optional, so a caller may omit it without shifting any other argument; omitted, nothing is recorded.
    @Optional() @Inject(AuthEventsRecorder) private readonly events?: AuthEventsRecorder,
    // Registered only with `controllers.invitations`, so only a process that mounts it withdraws; an invitation
    // held on the same Redis index by another instance or service is not seen from a process without it.
    @Optional() @Inject(InvitationService) private readonly invitations?: InvitationService,
    // Last, like the parameters before it. Sends the notice of a scheduled deletion; omitted, none is sent.
    @Optional()
    @Inject(BYMAX_AUTH_EMAIL_PROVIDER)
    private readonly emailProvider?: IEmailProvider
  ) {}

  /**
   * Refuses to boot when the route is enabled but the repository cannot delete, or cannot hold a
   * scheduled deletion while the grace period is above zero.
   *
   * This service is registered only when `controllers.accountDeletion` is on, so its presence is
   * the route being enabled; failing here rather than at a user's first request is what keeps a
   * deployment from answering a deletion it cannot perform.
   *
   * @throws When the configured {@link IUserRepository} has no callable `delete`: absent, `null`,
   *   or any value that is not a function. A value that is merely not `undefined` would boot, and
   *   the optional call at the deletion step would then skip the removal and report success. Also
   *   when `accountDeletion.graceDays` is above zero and any of `scheduleDeletion`,
   *   `cancelScheduledDeletion` and `beginDeletion` is missing.
   */
  onModuleInit(): void {
    if (typeof this.userRepo.delete !== 'function') {
      throw new Error(
        'BymaxAuthModule: controllers.accountDeletion is enabled but the configured user ' +
          'repository implements no delete.'
      )
    }
    assertSchedulingPort(this.userRepo, this.options.accountDeletion.graceDays)
  }

  /**
   * Deletes the caller's account.
   *
   * @param caller - The verified token's subject, tenant and session.
   * @param password - The password the caller submitted, if any.
   * @param context - Request metadata for the hooks.
   * @param resolutions - What to do with each workspace the account solely owns. Every entry is
   *   judged, and any workspace left unnamed refuses the request, before anything is written. An
   *   entry for a workspace that no longer blocks is skipped, so the same list can be sent again
   *   after a failure.
   * @throws {AuthException} `auth.validation` for a list that contradicts itself or a receiver who
   *   is not an active member or whose account is itself scheduled for deletion,
   *   `auth.insufficient_workspace_role` for a delete the owner role may not perform or when the
   *   caller's role changed before the write, `auth.token_invalid` when the account no longer
   *   exists, `auth.invalid_credentials`, `auth.account_locked` or
   *   `auth.reauthentication_required` when the re-proof fails, `auth.forbidden` when
   *   `beforeAccountDeletion` refuses, `auth.last_owner` while the account is the only owner of
   *   a workspace, and, with a grace period, `auth.account_state_conflict` when the row's status
   *   moved or a cancel won the race. A `delete` entry for a workspace that is not active answers
   *   `auth.workspace_suspended` before anything is written. Once the entries are applied,
   *   `auth.workspace_not_found` answers a workspace that is gone or whose owner the caller no
   *   longer is, `auth.workspace_pending_deletion` one scheduled for deletion in the meantime, and
   *   `auth.workspace_status_conflict` one suspended in the meantime.
   */
  async deleteAccount(
    caller: AccountDeletionCaller,
    password: string | undefined,
    context: HookContext,
    resolutions?: readonly WorkspaceResolution[]
  ): Promise<AccountDeletionSchedule | undefined> {
    assertResolutionsConsistent(caller.sub, resolutions)
    const ref = { id: caller.sub, tenantId: caller.tenantId }
    const user = await pinned(this.userRepo.findById(ref))
    if (user === null) throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    const waits = this.graceDays > 0
    if (waits) assertDeletionColumns(user)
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
    const plan = await pinned(this.planResolutions(caller, resolutions))
    const applyResolutions = plan.apply
    await pinned(this.assertAllowed(user, context))
    if (waits) {
      await pinned(this.assertAllNamed(ref.tenantId, user.id, plan.applied))
      return checked(await pinned(this.schedule(user, ref.tenantId, context, applyResolutions)))
    }
    await pinned(applyResolutions(context))
    await pinned(this.removeAccount(user, ref.tenantId, context))
    return undefined
  }

  /**
   * The end of every deletion, whichever way it began: the memberships, every session, the
   * library's records, the row, the second revocation and the cached status, then the news.
   * `deleteAccount` runs it at once and {@link finalizeDue} once the grace period is over.
   */
  private async removeAccount(
    user: AuthUser,
    tenantId: string,
    context: HookContext
  ): Promise<void> {
    await pinned(this.memberships?.removeAllForUser(tenantId, user.id, user.id, context))
    await pinned(
      revokeEverySession(this.redis, this.hooks, this.logger, {
        userId: user.id,
        tenantId,
        plane: 'dashboard',
        reason: 'account_deleted'
      })
    )
    await pinned(this.dropLibraryRecords(user, tenantId))
    await pinned(this.userRepo.delete?.({ id: user.id, tenantId }))
    await pinned(this.revokeAgain(user.id, tenantId, 'account_deleted'))
    await pinned(this.dropCachedStatus(user.id, tenantId))

    await pinned(this.announce(user, tenantId, context))
  }

  /** The grace period in days; omitted means 0, which deletes at once. */
  private get graceDays(): number {
    return (
      (this.options.accountDeletion as Partial<ResolvedOptions['accountDeletion']> | undefined)
        ?.graceDays ?? 0
    )
  }

  /**
   * Schedules the deletion of an account whose caller has proved who they are and whom the host
   * allowed. Every session ends first, so a failure there leaves nothing scheduled. The date is then
   * written, and only a written date goes on: the cache drop and a second revocation (each best
   * effort), then the workspace entries, then the news. A refused or repeated schedule therefore
   * leaves every workspace as it was.
   *
   * An entry that throws withdraws the date and the original error is rethrown. The withdrawal
   * names the account only and compares no date, since a store with a coarser timestamp would refuse
   * a legitimate withdrawal. So a cancel plus a new schedule between the claim and the withdrawal is
   * withdrawn too: the account stays and its owner asks again; nothing is deleted.
   *
   * Limits:
   * - The failing entry may itself be stored: a workspace write lands, then dropping the cached
   *   access can throw. Every entry before it stays applied too.
   * - A failed withdrawal is logged as `scheduled_deletion_withdrawal` and is the only sign of it.
   *   The account stays scheduled, the caller got an error, and no mail, hook or event went out; the
   *   host cancels it, then asks again; a repeat finds the stored date and applies no entry.
   * - A second request that arrives while the entries run answers 202 with the stored date, and
   *   that date is withdrawn if the first request's entry fails.
   * - A cancel that lands while the entries run does not stop them, and the scheduled notice still
   *   follows the cancelled one.
   * - A stop between the write and the entries leaves a scheduled account with an unresolved
   *   workspace, which {@link finalizeDue} holds as `blocked` and a cancel undoes.
   *
   * @param applyResolutions - The step that carries out the workspace entries, as the caller.
   * @returns The due date: the one just written, or the stored one when the request ran twice.
   * @throws {AuthException} `auth.account_state_conflict` when the row's status moved or a cancel won
   *   the race, `auth.token_invalid` when the account is gone, and, once the date is written, the
   *   error of the entry that failed (rethrown as it was).
   */
  private async schedule(
    user: AuthUser,
    tenantId: string,
    context: HookContext,
    applyResolutions: (context: HookContext) => Promise<void>
  ): Promise<AccountDeletionSchedule> {
    await pinned(this.revokeFirst(user.id, tenantId))
    const deleteAfter = new Date(Date.now() + this.graceDays * DAY_MS)
    const outcome = await pinned(
      (this.userRepo.scheduleDeletion ?? missingPort('scheduleDeletion')).call(this.userRepo, {
        id: user.id,
        tenantId,
        deleteAfter,
        expectedStatus: user.status
      })
    )
    switch (outcome) {
      case 'scheduled':
        await pinned(this.afterScheduling(user, tenantId, deleteAfter, context, applyResolutions))
        return checked({ deleteAfter })
      case 'already_scheduled':
        return checked({ deleteAfter: await pinned(this.storedDate(user.id, tenantId)) })
      case 'status_changed':
        throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
      default:
        throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }
  }

  /** The date the row holds now, for a request that found the deletion already scheduled. */
  private async storedDate(userId: string, tenantId: string): Promise<Date> {
    const current = await pinned(this.userRepo.findById({ id: userId, tenantId }))
    const stored = current?.deletionScheduledAt
    if (stored === null || stored === undefined) {
      throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
    }
    return checked(stored)
  }

  /**
   * What follows a written due date: the cache and a second revocation, the workspace entries, then
   * the news. A failing entry withdraws the date before the news is sent.
   */
  private async afterScheduling(
    user: AuthUser,
    tenantId: string,
    deleteAfter: Date,
    context: HookContext,
    applyResolutions: (context: HookContext) => Promise<void>
  ): Promise<void> {
    await pinned(this.dropCachedStatus(user.id, tenantId))
    await pinned(this.revokeAgain(user.id, tenantId, 'all_sessions_revoked'))
    try {
      await pinned(applyResolutions(context))
    } catch (err: unknown) {
      await pinned(this.withdrawSchedule(user.id, tenantId))
      throw err
    }
    this.notifyScheduled(user, tenantId, deleteAfter)
    const after = this.hooks?.onAccountDeletionScheduled?.bind(this.hooks)
    if (after !== undefined) {
      const account = { id: user.id, tenantId, email: user.email, deleteAfter }
      runDetached(this.logger, () => after(account, context), 'onAccountDeletionScheduled')
    }
    await pinned(this.settleEvent('account_deletion_scheduled', user.id, tenantId, context))
  }

  /**
   * Takes back a date whose workspace entries failed, and drops the cached status. Best effort: the
   * caller is about to rethrow the entry's own error, which is the one it can act on, so a failure
   * here is logged and not raised.
   */
  private async withdrawSchedule(userId: string, tenantId: string): Promise<void> {
    try {
      await pinned(
        (this.userRepo.cancelScheduledDeletion ?? missingPort('cancelScheduledDeletion')).call(
          this.userRepo,
          { id: userId, tenantId }
        )
      )
    } catch (err: unknown) {
      logStore(this.logger, 'AUTH_STORE_FAILED', 'scheduled_deletion_withdrawal', err)
    }
    await pinned(this.dropCachedStatus(userId, tenantId))
  }

  /** Mails the account the due date. Not awaited: the date is already written. */
  private notifyScheduled(user: AuthUser, tenantId: string, deleteAfter: Date): void {
    const provider = this.emailProvider
    if (provider?.sendAccountDeletionScheduledNotification === undefined) return
    void (async (): Promise<void> => {
      try {
        await pinned(
          sendWithLocale(this.userRepo, { id: user.id, tenantId }, (...locale) =>
            provider.sendAccountDeletionScheduledNotification?.(
              tenantId,
              user.email,
              deleteAfter,
              ...locale
            )
          )
        )
      } catch (err: unknown) {
        logDelivery(this.logger, 'accountDeletionScheduled', err)
      }
    })()
  }

  /** Records one account event as the caller's own. */
  private async settleEvent(
    type: 'account_deletion_scheduled' | 'account_deletion_cancelled',
    userId: string,
    tenantId: string,
    context: HookContext
  ): Promise<void> {
    await pinned(
      this.events?.settle({
        type,
        plane: 'dashboard',
        tenantId,
        userId,
        ip: context.ip,
        userAgent: context.userAgent
      })
    )
  }

  /** Ends every session of the account and advances its token epoch, for a scheduling or a cancel. */
  private async revokeFirst(userId: string, tenantId: string): Promise<void> {
    await pinned(
      revokeEverySession(this.redis, this.hooks, this.logger, {
        userId,
        tenantId,
        plane: 'dashboard',
        reason: 'all_sessions_revoked'
      })
    )
  }

  /**
   * Reads the workspaces the account solely owns once more, after the host's hook, and refuses the
   * request when one is not among those the plan will apply, or when the read does not reach the last
   * page. The first judgement predates the hook, and an empty list is not judged at all. The ids
   * compared are the ones that will be applied, not the ones in the body: an entry the first read
   * dropped is never judged or applied, so naming it does not cover it.
   *
   * @throws {AuthException} `auth.last_owner` with the workspaces nothing resolved.
   */
  private async assertAllNamed(
    tenantId: string,
    userId: string,
    applied: ReadonlySet<string>
  ): Promise<void> {
    const scan = await pinned(this.memberships?.soleOwnedBlocking(tenantId, userId))
    if (scan === undefined) return
    const unnamed = scan.rows.filter((workspace) => !applied.has(workspace.id))
    const more = scan.rows.length > MAX_PAGE_SIZE || !scan.complete
    if (unnamed.length > 0 || more) throw lastOwner(unnamed.slice(0, MAX_PAGE_SIZE), more)
  }

  /**
   * Withdraws a scheduled deletion on the account's behalf. It asks for no proof: a caller that
   * already holds one (the cancel route) or that is the host's own back office calls it.
   *
   * Only a scheduled account is touched. Its sessions end first, because the date is what kept it
   * signed out, then the date is cleared and the cached status dropped. The row's `status` is never
   * written by a schedule or by this, so a ban applied meanwhile stays. What a cancel cannot give
   * back: the sessions it ended, and any workspace transfer or deletion the schedule applied.
   *
   * @param ref - The account.
   * @param context - Request metadata for the hook; a job's has none, so a minimal one is used. A
   *   `context.actor` reaches `onAccountDeletionCancelled`, but the recorded event does not carry it.
   * @returns `cancelled`, or `not_scheduled` when the account exists and nothing was scheduled.
   * @throws {AuthException} `auth.account_state_conflict` once the final deletion has begun,
   *   `auth.token_invalid` when the account no longer exists, whether the first read or the port
   *   finds it gone.
   */
  async cancel(ref: TenantScopedUserRef, context?: HookContext): Promise<CancelDeletionResult> {
    const user = await pinned(this.userRepo.findById(ref))
    if (user === null) throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    if (!isDateSet(user.deletionScheduledAt)) return 'not_scheduled'
    if (isDateSet(user.deletionStartedAt)) {
      throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
    }
    await pinned(this.revokeFirst(user.id, ref.tenantId))
    const outcome = await pinned(
      (this.userRepo.cancelScheduledDeletion ?? missingPort('cancelScheduledDeletion')).call(
        this.userRepo,
        { id: user.id, tenantId: ref.tenantId }
      )
    )
    if (outcome === 'in_progress') throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
    if (outcome === 'not_found') throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    if (outcome !== 'cancelled') return 'not_scheduled'
    await pinned(this.dropCachedStatus(user.id, ref.tenantId))
    await pinned(this.announceCancelled(user, ref.tenantId, context ?? systemContext(user)))
    return 'cancelled'
  }

  /** Tells the host and the event log that a deletion was withdrawn. */
  private async announceCancelled(
    user: AuthUser,
    tenantId: string,
    context: HookContext
  ): Promise<void> {
    const after = this.hooks?.onAccountDeletionCancelled?.bind(this.hooks)
    if (after !== undefined) {
      const account = { id: user.id, tenantId, email: user.email }
      runDetached(this.logger, () => after(account, context), 'onAccountDeletionCancelled')
    }
    await pinned(this.settleEvent('account_deletion_cancelled', user.id, tenantId, context))
  }

  /**
   * Deletes an account whose grace period is over. A host job calls it for each due account it finds.
   *
   * It claims the account with `beginDeletion` before touching anything, so a cancel that arrives
   * later is refused rather than answered as done; a cancel that got there first wins and nothing is
   * removed. The rest is the same end a deletion at once takes. `beforeAccountDeletion` does not run
   * again: it was asked when the deletion was scheduled. The row's `status` plays no part, so a ban
   * does not hold a due deletion back.
   *
   * A retry is safe: a claimed account resumes, and every step after the claim can run again. An
   * account that still solely owns a workspace answers `blocked`, before or after the claim. After it,
   * the account can no longer be cancelled, and the deletion finishes on a retry once the host gives
   * that workspace another owner.
   *
   * Known limit: if `delete` commits and the call then throws or the process stops, the retry finds
   * no row and answers `not_found`, so the second revocation and `afterAccountDeletion` do not run.
   *
   * @param ref - The account.
   * @param context - Request metadata for the hooks; a job's has none, so a minimal one is used. A
   *   `context.actor` reaches `afterAccountDeletion`, but the recorded event does not carry it.
   * @returns `deleted`, or why nothing was deleted.
   */
  async finalizeDue(ref: TenantScopedUserRef, context?: HookContext): Promise<FinalizeDueResult> {
    const user = await pinned(this.userRepo.findById(ref))
    if (user === null) return 'not_found'
    const due = user.deletionScheduledAt
    if (!isDateSet(due)) return 'not_scheduled'
    if (due.getTime() > Date.now()) return 'not_due'
    if (await pinned(this.ownsAlone(ref))) return 'blocked'
    const claim = await pinned(
      (this.userRepo.beginDeletion ?? missingPort('beginDeletion')).call(this.userRepo, {
        ...ref,
        expectedDeletionScheduledAt: due
      })
    )
    if (claim === 'not_found') return 'not_found'
    if (claim !== 'begun' && claim !== 'already_begun') return 'not_scheduled'
    try {
      await pinned(this.removeAccount(user, ref.tenantId, context ?? systemContext(user)))
    } catch (err: unknown) {
      if (err instanceof AuthException && errorCode(err) === AUTH_ERROR_CODES.LAST_OWNER) {
        return 'blocked'
      }
      throw err
    }
    return 'deleted'
  }

  /** Whether the account solely owns a workspace that nothing has resolved. */
  private async ownsAlone(ref: TenantScopedUserRef): Promise<boolean> {
    const scan = await pinned(this.memberships?.soleOwnedBlocking(ref.tenantId, ref.id))
    return scan !== undefined && (scan.rows.length > 0 || !scan.complete)
  }

  /**
   * Logs the removal, tells `afterAccountDeletion` without awaiting it, then records the event last: a
   * refused append in `required` mode must not stop the host hearing of a row that is already gone.
   */
  private async announce(user: AuthUser, tenantId: string, context: HookContext): Promise<void> {
    logEvent(this.logger, 'AUTH_ACCOUNT_DELETED', { tenantId: user.tenantId, userId: user.id })
    const after = this.hooks?.afterAccountDeletion?.bind(this.hooks)
    if (after !== undefined) {
      const account = { id: user.id, tenantId, email: user.email }
      runDetached(this.logger, () => after(account, context), 'afterAccountDeletion')
    }
    await pinned(
      this.events?.settle({
        type: 'account_deleted',
        plane: 'dashboard',
        tenantId,
        userId: user.id,
        ip: context.ip,
        userAgent: context.userAgent
      })
    )
  }

  /**
   * Reads what a deletion would meet, for the account's own session: whether one is scheduled, when
   * it falls due, and which workspaces the account solely owns, so a screen shows what blocks it
   * before the user tries.
   *
   * Changes nothing and asks for no re-proof.
   *
   * @param caller - The session's account.
   * @returns The status, with at most 100 blocking workspaces.
   */
  async readStatus(caller: AccountDeletionCaller): Promise<AccountDeletionStatus> {
    const ref = { id: caller.sub, tenantId: caller.tenantId }
    const user = await pinned(this.userRepo.findById(ref))
    const scan = await pinned(this.memberships?.soleOwnedBlocking(caller.tenantId, caller.sub))
    const due = user?.deletionScheduledAt
    const blockingWorkspaces = (scan?.rows ?? []).slice(0, MAX_PAGE_SIZE)
    return checked({
      status: isDateSet(due) ? 'scheduled' : 'none',
      deleteAfter: isDateSet(due) ? due.toISOString() : null,
      graceDays: this.graceDays,
      blockingWorkspaces
    })
  }

  /** Asks the host's `beforeAccountDeletion`; a refusal or a throw stops the deletion. */
  private async assertAllowed(user: AuthUser, context: HookContext): Promise<void> {
    const verdict = await pinned(this.hooks?.beforeAccountDeletion?.(toSafeUser(user), context))
    if (verdict !== undefined && !verdict.allowed) {
      throw new AuthException(AUTH_ERROR_CODES.FORBIDDEN, [
        { field: 'account', message: verdict.reason ?? 'Account deletion was refused' }
      ])
    }
  }

  /**
   * Judges every named workspace and refuses the unnamed ones, writing nothing.
   *
   * @returns The step that carries out the entries that still apply (those naming a workspace the
   *   account solely owns now), as the caller, and the ids of those entries. A transfer keeps the
   *   caller a co-owner, so a later failure leaves the workspace owned and a retry completes. Nothing
   *   to carry out is a step that does nothing.
   */
  private async planResolutions(
    caller: AccountDeletionCaller,
    resolutions: readonly WorkspaceResolution[] | undefined
  ): Promise<ResolutionPlan> {
    const group = this.options.workspaces
    const { memberships, workspaces } = this
    // The three are registered together: without the workspaces an account owns none to resolve.
    if (group === undefined || memberships === undefined || workspaces === undefined) {
      return checked({ apply: checked(NOTHING), applied: new Set() })
    }
    // A JSON `null` passes `@IsOptional()` and reaches here as no list at all.
    const entries = resolutions ?? []
    if (entries.length === 0) return checked({ apply: checked(NOTHING), applied: new Set() })
    const { rows: blocking, complete } = await pinned(
      memberships.soleOwnedBlocking(caller.tenantId, caller.sub)
    )
    const named = new Set(entries.map((entry) => entry.workspaceId))
    const unnamed = blocking.filter((workspace) => !named.has(workspace.id))
    // A read that holds more than one page of them, or that ended before the store's last page,
    // cannot say which of the rest are named, so nothing is applied: the entries would be judged
    // against a set that is known to be incomplete.
    const more = blocking.length > MAX_PAGE_SIZE || !complete
    if (unnamed.length > 0 || more) {
      throw lastOwner(unnamed.slice(0, MAX_PAGE_SIZE), more)
    }

    const owning = new Map(blocking.map((workspace) => [workspace.id, workspace.status]))
    const applicable = entries.filter((entry) => owning.has(entry.workspaceId))
    const actor = { userId: caller.sub, role: group.roles.ownerRole }
    for (const entry of applicable) {
      const status = owning.get(entry.workspaceId)
      await pinned(
        judgeEntry(entry, status, { memberships, group, tenantId: caller.tenantId, actor })
      )
    }
    const apply = checked(async (context: HookContext) => {
      for (const entry of applicable) {
        const ref = { tenantId: caller.tenantId, workspaceId: entry.workspaceId }
        if (entry.action === 'transfer') {
          await pinned(
            memberships.transferOwnership(ref, actor, entry.toUserId as string, null, context)
          )
        } else {
          await pinned(workspaces.scheduleDeletion(ref, actor, context))
        }
      }
    })
    return checked({ apply, applied: new Set(applicable.map((entry) => entry.workspaceId)) })
  }

  /**
   * Drops what the library keeps about the account outside its sessions.
   *
   * The one-time codes and the tenant's pending invitation are keyed by tenant and address, not by the
   * account, which is why they are dropped: a code left behind would still verify once the same address
   * registers again, and an invitation left behind would stay pending for the address. The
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
        async (): Promise<void> => {
          await pinned(this.invitations?.withdrawInvitationFor(tenantId, user.email))
        },
        (): Promise<void> => this.accountStatus.invalidate({ userId: user.id, tenantId })
      ])
    )
    raiseFirst(failures)
  }

  /**
   * Ends every session once more, best effort, after the row is gone or the due date is written: a
   * sign-in that finished between the first revocation and that write holds a live access token of
   * an account that may no longer act. A thrown error would report a failure for work that already
   * succeeded, so it only logs.
   */
  private async revokeAgain(
    userId: string,
    tenantId: string,
    reason: SessionsRevokedEvent['reason']
  ): Promise<void> {
    try {
      await pinned(
        revokeEverySession(this.redis, this.hooks, this.logger, {
          userId,
          tenantId,
          plane: 'dashboard',
          reason
        })
      )
    } catch (err: unknown) {
      logStore(this.logger, 'AUTH_STORE_FAILED', 'redis', err)
    }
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

/**
 * Refuses a call whose repository method is absent. The boot check requires the three methods only
 * while `graceDays` is above 0, so rows scheduled earlier can outlive a host that lowered it to 0
 * and dropped them; a clear error beats a result that reads as "nothing to do".
 */
function missingPort(name: string): never {
  throw new Error(
    `The user repository has no ${name}, which a scheduled account deletion needs: ` +
      'implement it, or clear the scheduled rows before lowering accountDeletion.graceDays to 0.'
  )
}

/** The stable code an {@link AuthException} carries in its body. */
function errorCode(err: AuthException): unknown {
  return (err.getResponse() as { error?: { code?: unknown } }).error?.code
}

/**
 * Refuses a row that was read without the deletion columns, before anything is written: a due
 * date written beside a row the library cannot read it from would never be honoured.
 */
function assertDeletionColumns(user: AuthUser): void {
  if (user.deletionScheduledAt === undefined || user.deletionStartedAt === undefined) {
    throw new Error(
      'The user repository returned a row without deletionScheduledAt and deletionStartedAt, ' +
        'which accountDeletion.graceDays above 0 needs: return null for a row with no schedule.'
    )
  }
}

/** A hook context for a deletion no request made, such as a host job's. */
function systemContext(user: AuthUser): HookContext {
  return {
    plane: 'dashboard',
    userId: user.id,
    tenantId: user.tenantId,
    ip: '',
    userAgent: '',
    sanitizedHeaders: {}
  }
}

/** The judged workspace entries: the step that carries them out, and the workspace ids it covers. */
interface ResolutionPlan {
  readonly apply: (context: HookContext) => Promise<void>
  readonly applied: ReadonlySet<string>
}

/** The step of a deletion that has no workspace to resolve. */
const NOTHING = async (): Promise<void> => undefined
