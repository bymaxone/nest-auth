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
import { AuthHooksRef } from '../utils/auth-hooks-ref'
import { sendWithLocale } from '../utils/email-locale'
import { passwordHashOrNull } from '../utils/has-password'
import { isDateSet } from '../utils/is-date-set'
import { toSafeUser } from '../utils/mfa-safe-user'
import { normalizeEmail } from '../utils/normalize-email'
import { attemptInOrder, recordAfter, type AccountEventClient } from '../utils/record-account-event'
import { runDetached } from '../utils/run-detached'
import { revokeEverySession, type RevocationRow } from '../utils/session-revocation'
import { checked, pinned, PinnedAll } from '../utils/settle'
import { raiseFirst, settleWrites } from '../utils/settle-writes'
import {
  assertResolutionsConsistent,
  lastOwner,
  planResolutions
} from './account-deletion-resolutions'
import {
  assertDeletionColumns,
  errorCode,
  missingPort,
  systemContext
} from './account-deletion-support'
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
    @Inject(AuthHooksRef) private readonly hooksRef: AuthHooksRef,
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

  /** The host's hooks, read from the module's binding when a hook is needed. */
  private get hooks(): IAuthHooks | null {
    return this.hooksRef.get()
  }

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
        passwordHashOrNull(user),
        password,
        ref.tenantId,
        caller.sid
      )
    )
    const plan = await pinned(
      planResolutions(
        {
          group: this.options.workspaces,
          memberships: this.memberships,
          workspaces: this.workspaces
        },
        caller,
        resolutions
      )
    )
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
   * The end of every deletion, whichever way it began: the memberships, then {@link erase}.
   * `deleteAccount` runs it at once and {@link finalizeDue} once the grace period is over.
   */
  private async removeAccount(
    user: AuthUser,
    tenantId: string,
    context: HookContext
  ): Promise<void> {
    await pinned(this.memberships?.removeAllForUser(tenantId, user.id, user.id, context))
    await pinned(this.erase(user, tenantId, context))
  }

  /**
   * Ends the sessions, removes the account and its library records, tells the host, and stores the
   * rows last: a refused append in `required` mode must not stop the host hearing of a row that is
   * already gone. The `account_deleted` row is stored only once the row is gone, then the
   * `sessions_revoked` row of each sweep; the first refusal is the one raised.
   */
  private async erase(user: AuthUser, tenantId: string, context: HookContext): Promise<void> {
    const client = { ip: context.ip, userAgent: context.userAgent }
    const rows: RevocationRow[] = [
      await pinned(this.endEverySession(user.id, tenantId, client, 'account_deleted'))
    ]
    let deleted = false
    await pinned(
      recordAfter(
        async () => {
          await pinned(this.dropLibraryRecords(user, tenantId))
          await pinned(this.userRepo.delete?.({ id: user.id, tenantId }))
          deleted = true
          await pinned(this.revokeAgain(user.id, tenantId, client, rows, 'account_deleted'))
          await pinned(this.dropCachedStatus(user.id, tenantId))
          this.announce(user, tenantId, context)
        },
        () =>
          attemptInOrder([
            ...(deleted ? [(): Promise<void> => this.recordDeleted(user, tenantId, context)] : []),
            ...rows
          ])
      )
    )
  }

  /** Ends every session of the account; returns the step that stores the row. */
  private async endEverySession(
    userId: string,
    tenantId: string,
    client: AccountEventClient,
    reason: SessionsRevokedEvent['reason']
  ): Promise<RevocationRow> {
    return checked(
      await pinned(
        revokeEverySession(
          this.redis,
          this.hooks,
          this.logger,
          { userId, tenantId, plane: 'dashboard', reason },
          this.events ?? null,
          client
        )
      )
    )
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
   * leaves every workspace as it was. The `sessions_revoked` row of each sweep that ran is stored
   * last, whatever the rest did, and a refused row answers `503` with the sessions already ended.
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
    const rows: RevocationRow[] = []
    return checked(
      await pinned(
        recordAfter(
          () => this.writeSchedule(user, tenantId, context, applyResolutions, rows),
          () => attemptInOrder(rows)
        )
      )
    )
  }

  /** The writes of {@link schedule}; the step of each sweep that ran is added to `rows`. */
  private async writeSchedule(
    user: AuthUser,
    tenantId: string,
    context: HookContext,
    applyResolutions: (context: HookContext) => Promise<void>,
    rows: RevocationRow[]
  ): Promise<AccountDeletionSchedule> {
    const client = { ip: context.ip, userAgent: context.userAgent }
    rows.push(await pinned(this.revokeFirst(user.id, tenantId, client)))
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
        await pinned(
          this.afterScheduling(user, tenantId, deleteAfter, { context, applyResolutions, rows })
        )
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
    step: {
      context: HookContext
      applyResolutions: (context: HookContext) => Promise<void>
      rows: RevocationRow[]
    }
  ): Promise<void> {
    const { context, applyResolutions, rows } = step
    const client = { ip: context.ip, userAgent: context.userAgent }
    await pinned(this.dropCachedStatus(user.id, tenantId))
    await pinned(this.revokeAgain(user.id, tenantId, client, rows, 'all_sessions_revoked'))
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

  /**
   * Ends every session of the account and advances its token epoch, for a scheduling or a cancel;
   * returns the step that stores the row.
   */
  private async revokeFirst(
    userId: string,
    tenantId: string,
    client: AccountEventClient
  ): Promise<RevocationRow> {
    return checked(
      await pinned(this.endEverySession(userId, tenantId, client, 'all_sessions_revoked'))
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
   * back: the sessions it ended, and any workspace transfer or deletion the schedule applied. The
   * `sessions_revoked` row is stored last, whatever the rest did, and a refused row answers `503`
   * with the sessions already ended.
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
    const rows: RevocationRow[] = []
    return checked(
      await pinned(
        recordAfter(
          () => this.withdraw(user, ref.tenantId, context ?? systemContext(user), rows),
          () => attemptInOrder(rows)
        )
      )
    )
  }

  /** The writes of {@link cancel}; the step of the sweep is added to `rows` once it ran. */
  private async withdraw(
    user: AuthUser,
    tenantId: string,
    context: HookContext,
    rows: RevocationRow[]
  ): Promise<CancelDeletionResult> {
    const client = { ip: context.ip, userAgent: context.userAgent }
    rows.push(await pinned(this.revokeFirst(user.id, tenantId, client)))
    const outcome = await pinned(
      (this.userRepo.cancelScheduledDeletion ?? missingPort('cancelScheduledDeletion')).call(
        this.userRepo,
        { id: user.id, tenantId }
      )
    )
    if (outcome === 'in_progress') throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
    if (outcome === 'not_found') throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    if (outcome !== 'cancelled') return 'not_scheduled'
    await pinned(this.dropCachedStatus(user.id, tenantId))
    await pinned(this.announceCancelled(user, tenantId, context))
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

  /** Logs the removal and tells `afterAccountDeletion` without awaiting it. */
  private announce(user: AuthUser, tenantId: string, context: HookContext): void {
    logEvent(this.logger, 'AUTH_ACCOUNT_DELETED', { tenantId: user.tenantId, userId: user.id })
    const after = this.hooks?.afterAccountDeletion?.bind(this.hooks)
    if (after !== undefined) {
      const account = { id: user.id, tenantId, email: user.email }
      runDetached(this.logger, () => after(account, context), 'afterAccountDeletion')
    }
  }

  /** Stores the `account_deleted` row. */
  private async recordDeleted(
    user: AuthUser,
    tenantId: string,
    context: HookContext
  ): Promise<void> {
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
   * succeeded, so it only logs; the row of a sweep that ran is added to `rows`, for the caller to
   * store with the others.
   */
  private async revokeAgain(
    userId: string,
    tenantId: string,
    client: AccountEventClient,
    rows: RevocationRow[],
    reason: SessionsRevokedEvent['reason']
  ): Promise<void> {
    try {
      rows.push(await pinned(this.endEverySession(userId, tenantId, client, reason)))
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
