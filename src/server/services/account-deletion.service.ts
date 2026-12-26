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
  BlockingWorkspace,
  WorkspaceResolution
} from '../../shared/types/account-deletion.types'
import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import type { ResolvedWorkspaceOptions } from '../config/workspace-options'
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
import { acceptsWorkspaceRole } from '../utils/workspace-access-decision'
import { AccountStatusService } from './account-status.service'
import { AuthEventsRecorder } from './auth-events.recorder'
import { InvitationService } from './invitation.service'
import { MAX_PAGE_SIZE, MembershipService } from './membership.service'
import { MfaService } from './mfa.service'
import { OtpService } from './otp.service'
import { ReauthenticationService } from './reauthentication.service'
import { WorkspaceService } from './workspace.service'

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
    @Optional() @Inject(InvitationService) private readonly invitations?: InvitationService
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
   * @param resolutions - What to do with each workspace the account solely owns. Every entry is
   *   judged, and any workspace left unnamed refuses the request, before anything is written. An
   *   entry for a workspace that no longer blocks is skipped, so the same list can be sent again
   *   after a failure.
   * @throws {AuthException} `auth.validation` for a list that contradicts itself or a receiver who
   *   is not an active member, `auth.insufficient_workspace_role` for a delete the owner role may
   *   not perform, `auth.token_invalid` when the account no longer exists,
   *   `auth.invalid_credentials`, `auth.account_locked` or `auth.reauthentication_required` when
   *   the re-proof fails, `auth.forbidden` when `beforeAccountDeletion` refuses, and
   *   `auth.last_owner` while the account is the only owner of a workspace.
   */
  async deleteAccount(
    caller: AccountDeletionCaller,
    password: string | undefined,
    context: HookContext,
    resolutions?: readonly WorkspaceResolution[]
  ): Promise<void> {
    assertResolutionsConsistent(caller.sub, resolutions)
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
    const applyResolutions = await pinned(this.planResolutions(caller, resolutions))
    await pinned(this.assertAllowed(user, context))
    await pinned(applyResolutions(context))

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
    await pinned(this.revokeAfterRemoval(user.id, ref.tenantId))
    await pinned(this.dropCachedStatus(user.id, ref.tenantId))

    await pinned(this.announce(user, ref.tenantId, context))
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
    const scan = await pinned(this.memberships?.soleOwnedBlocking(caller.tenantId, caller.sub))
    const blockingWorkspaces = (scan?.rows ?? []).slice(0, MAX_PAGE_SIZE)
    return checked({ status: 'none', deleteAfter: null, graceDays: 0, blockingWorkspaces })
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
   *   account solely owns now), as the caller. A transfer keeps the caller a co-owner, so a later
   *   failure leaves the workspace owned and a retry completes. Nothing to carry out is a step that
   *   does nothing.
   */
  private async planResolutions(
    caller: AccountDeletionCaller,
    resolutions: readonly WorkspaceResolution[] | undefined
  ): Promise<(context: HookContext) => Promise<void>> {
    const group = this.options.workspaces
    const { memberships, workspaces } = this
    // The three are registered together: without the workspaces an account owns none to resolve.
    if (group === undefined || memberships === undefined || workspaces === undefined) {
      return checked(NOTHING)
    }
    // A JSON `null` passes `@IsOptional()` and reaches here as no list at all.
    const entries = resolutions ?? []
    if (entries.length === 0) return checked(NOTHING)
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
    return checked(async (context: HookContext) => {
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
   * Ends every session once more after the row is gone: a sign-in that finished between the first
   * revocation and the removal holds a live access token of an account that no longer exists.
   * Best effort, since the account is already deleted.
   */
  private async revokeAfterRemoval(userId: string, tenantId: string): Promise<void> {
    try {
      await pinned(
        revokeEverySession(this.redis, this.hooks, this.logger, {
          userId,
          tenantId,
          plane: 'dashboard',
          reason: 'account_deleted'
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

/** The step of a deletion that has no workspace to resolve. */
/** What judging one entry needs: the services that will perform it and who performs it. */
interface EntryJudgment {
  memberships: MembershipService
  group: ResolvedWorkspaceOptions
  tenantId: string
  actor: { userId: string; role: string }
}

/**
 * Judges one entry against what its write will need, so a refusal comes before any write.
 *
 * @throws {AuthException} The refusal the write would have met: an invalid transfer target, a
 *   delete the role may not perform, or a workspace that is not active.
 */
async function judgeEntry(
  entry: WorkspaceResolution,
  status: string | undefined,
  { memberships, group, tenantId, actor }: EntryJudgment
): Promise<void> {
  if (entry.action === 'transfer') {
    const ref = { tenantId, workspaceId: entry.workspaceId }
    // `assertResolutionsConsistent` refused a transfer without a receiver before this ran.
    const toUserId = entry.toUserId as string
    memberships.assertMayTransfer(actor, toUserId, null)
    await pinned(memberships.assertTransferTarget(ref, toUserId))
    return
  }
  if (!acceptsWorkspaceRole(group.permissions.deleteWorkspace, actor.role, group.roles.hierarchy)) {
    throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_WORKSPACE_ROLE)
  }
  // Only an active workspace can be scheduled; refusing here keeps the write from failing
  // part-way through the entries.
  if (status !== 'active') throw new AuthException(AUTH_ERROR_CODES.WORKSPACE_SUSPENDED)
}

const NOTHING = async (): Promise<void> => undefined

/** The `409` for workspaces the account would leave without an owner. */
function lastOwner(workspaces: BlockingWorkspace[], more: boolean): AuthException {
  return new AuthException(AUTH_ERROR_CODES.LAST_OWNER, { workspaces, ...(more && { more }) })
}

/**
 * Refuses, from the body alone, a list that contradicts itself: a workspace named twice, a transfer
 * with no receiver or to the caller, a delete that names a receiver. Spends nothing, so it runs
 * before the password is checked.
 */
function assertResolutionsConsistent(
  callerId: string,
  resolutions: readonly WorkspaceResolution[] | undefined
): void {
  const seen = new Set<string>()
  const problems: Array<{ field: string; message: string }> = []
  resolutions?.forEach((entry, index) => {
    const at = `workspaces.${index}`
    // A JSON `null` passes `@IsOptional()`; as a receiver it means none was given.
    const receiver = entry.toUserId ?? undefined
    if (seen.has(entry.workspaceId)) {
      problems.push({ field: `${at}.workspaceId`, message: 'workspaceId is named more than once' })
    }
    seen.add(entry.workspaceId)
    if (entry.action === 'delete' && receiver !== undefined) {
      problems.push({ field: `${at}.toUserId`, message: 'toUserId applies to a transfer only' })
    }
    if (entry.action === 'transfer' && receiver === undefined) {
      problems.push({ field: `${at}.toUserId`, message: 'toUserId is required for a transfer' })
    }
    if (entry.action === 'transfer' && receiver === callerId) {
      problems.push({ field: `${at}.toUserId`, message: 'ownership cannot be handed to oneself' })
    }
  })
  if (problems.length > 0) throw new AuthException(AUTH_ERROR_CODES.VALIDATION, problems)
}
