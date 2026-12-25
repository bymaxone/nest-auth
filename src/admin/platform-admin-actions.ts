/**
 * @fileoverview The administrative writes on one platform administrator: role, status and sessions.
 *
 * Each write is a compare-and-set on the platform user port, decided there together with the last-holder
 * check, and is followed by the step that makes it take effect: the access tokens of a role change, the
 * sessions of a suspension. The caller and the target's reach are checked before any port write, and again
 * on every row a lost race makes this re-read. A repeat of a write that already stands runs the same steps,
 * so a first call that wrote and then failed to end the sessions is completed by the second.
 *
 * @layer Admin
 */

import { Inject, Injectable, Optional } from '@nestjs/common'

import {
  AUTH_ERROR_CODES,
  AuthException,
  BYMAX_AUTH_OPTIONS,
  PlatformAuthService
} from '@bymax-one/nest-auth'
import type {
  AdminAuditActor,
  IPlatformUserRepository,
  ResolvedOptions
} from '@bymax-one/nest-auth'

import { blockedForDirectory, refusal } from './account-action-support'
import { assertActor, assertPlatformRoleWithinReach } from './admin-actor'
import type { AdminActorInput } from './admin-actor'
import { AdminAuditRunner } from './admin-audit-runner'
import type { AdminStatuses } from './admin-options'
import {
  PLATFORM_SCOPE,
  assertPlatformNotSelf,
  assertPlatformOutranks
} from './platform-actor-reach'
import { readPlatformId, readPlatformReason, readPlatformRole } from './platform-admin-input'
import {
  BYMAX_AUTH_ADMIN_PLATFORM_PROTECTED_ROLE,
  BYMAX_AUTH_ADMIN_PLATFORM_STATUSES,
  BYMAX_AUTH_ADMIN_PLATFORM_USERS
} from './platform-admin-options'
import { readAdministrator, viewPolicyOf } from './platform-admin-rows'
import type { PlatformAdministratorView } from './platform-admin.types'

/** How many times a write that lost a race re-reads the administrator before it gives up. */
const WRITE_ATTEMPTS = 3

/** What the actions read of the authentication module's options. */
type ActionOptions = Pick<ResolvedOptions, 'roles' | 'platform' | 'blockedStatuses'>

/** The writes this class makes, each needing a different part of the deployment. */
export type PlatformAction = 'changeRole' | 'suspend' | 'reactivate' | 'revokeSessions'

/** What an action needs of the deployment, besides a repository. */
interface Needs {
  method?: 'updateRole' | 'updateStatusGuarded'
  sessions: boolean
}

/** What a deployment must hold for an action, in the order its absence is reported. */
function needsOf(action: PlatformAction): Needs {
  switch (action) {
    case 'changeRole':
      return { method: 'updateRole', sessions: true }
    case 'suspend':
      return { method: 'updateStatusGuarded', sessions: true }
    case 'reactivate':
      return { method: 'updateStatusGuarded', sessions: true }
    case 'revokeSessions':
      return { sessions: true }
  }
}

/** What an action's body returns: the administrator afterwards and whether the write changed nothing. */
interface Outcome {
  view: PlatformAdministratorView
  unchanged?: boolean
}

/** The administrative writes on one platform administrator. */
@Injectable()
export class PlatformAdminActions {
  constructor(
    private readonly audit: AdminAuditRunner,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ActionOptions,
    @Inject(BYMAX_AUTH_ADMIN_PLATFORM_STATUSES) private readonly statuses: AdminStatuses,
    @Optional()
    @Inject(BYMAX_AUTH_ADMIN_PLATFORM_USERS)
    private readonly users?: IPlatformUserRepository,
    @Optional()
    @Inject(BYMAX_AUTH_ADMIN_PLATFORM_PROTECTED_ROLE)
    private readonly protectedRole?: string,
    @Optional()
    @Inject(PlatformAuthService)
    private readonly platformAuth?: PlatformAuthService
  ) {}

  /**
   * Whether `action` would not answer `501 auth.feature_not_configured` on this deployment.
   *
   * @param action - The write.
   * @returns `true` when the repository, its method, the platform plane and the session service it needs are all there.
   */
  can(action: PlatformAction): boolean {
    return this.absent(action) === undefined
  }

  /**
   * Changes an administrator's role, then ends the access tokens that carry the old one. Refresh sessions
   * stay, and the next refresh stamps the new role. A repeat with the role already held runs the same steps.
   *
   * @param input - `{ id, role }`: the administrator and a role of `roles.platformHierarchy`.
   * @param actor - A system caller, or a platform administrator other than the target whose role includes both the
   *   target's current role and the new one.
   * @returns The administrator as it stands afterwards.
   * @throws {@link AuthException} `auth.feature_not_configured`, `auth.forbidden`, `auth.insufficient_role`,
   *   `auth.validation`, `auth.user_not_found`, `auth.last_admin` for the last non-blocked holder of the
   *   protected role, `auth.account_state_conflict` when the row kept changing, and the audit refusals.
   */
  async changeRole(input: unknown, actor: AdminActorInput): Promise<PlatformAdministratorView> {
    const caller = assertActor(actor, PLATFORM_SCOPE)
    const { users, auth, protectedRole } = this.ready('changeRole')
    const id = readPlatformId(input)
    const hierarchy = this.hierarchy
    const role = readPlatformRole(input, hierarchy)
    assertPlatformNotSelf(actor, id)
    assertPlatformRoleWithinReach(actor, role, hierarchy)
    const write = users.updateRole as NonNullable<IPlatformUserRepository['updateRole']>
    return await this.audited('platform.admin.role_changed', caller, id, { to: role }, async () => {
      const row = await this.guarded(
        actor,
        users,
        await this.read(users, id),
        'role_changed',
        (held) =>
          write.call(users, {
            userId: id,
            expectedRole: held.role,
            expectedStatus: held.status,
            role,
            protectedRole,
            blockedStatuses: this.blocked(held)
          })
      )
      await auth.invalidatePlatformAccessTokens(id)
      return { view: await this.read(users, id), unchanged: row.role === role }
    })
  }

  /**
   * Suspends an administrator, then ends every one of its sessions. A repeat on a suspended account runs the
   * write again and ends the sessions again, so a first call that failed on the store is completed by it.
   *
   * @param input - `{ id, reason? }`; the reason, at most 500 characters, goes to the audit hook only.
   * @param actor - A system caller, or a platform administrator other than the target whose role includes the target's.
   * @returns The administrator as it stands afterwards.
   * @throws {@link AuthException} as {@link PlatformAdminActions.changeRole}, `auth.account_state_conflict` for a
   *   status other than the active or the suspended one.
   */
  async suspend(input: unknown, actor: AdminActorInput): Promise<PlatformAdministratorView> {
    const caller = assertActor(actor, PLATFORM_SCOPE)
    const { users, auth, protectedRole } = this.ready('suspend')
    const id = readPlatformId(input)
    const reason = readPlatformReason(input)
    assertPlatformNotSelf(actor, id)
    const details = reason === undefined ? undefined : { reason }
    return await this.audited('platform.admin.suspended', caller, id, details, async () => {
      const row = await this.writeStatus(actor, users, id, this.statuses.suspended, protectedRole)
      await auth.revokeAllPlatformSessions(id)
      return { view: await this.read(users, id), unchanged: row.status === this.statuses.suspended }
    })
  }

  /**
   * Reactivates an administrator. Before the write of the active status it ends every session of a suspended
   * account, on each row a lost race re-reads, so a suspension whose own sweep failed never lets old sessions
   * come back; a sweep that fails leaves the account suspended and the call failed. An account that is already
   * active is left alone and revokes nothing, and one whose status is neither the active nor the suspended one
   * is refused, so a status the host set for another reason is never unblocked here.
   *
   * @param input - `{ id }`.
   * @param actor - A system caller, or a platform administrator other than the target whose role includes the target's.
   * @returns The administrator as it stands afterwards.
   * @throws {@link AuthException} as {@link PlatformAdminActions.suspend}.
   */
  async reactivate(input: unknown, actor: AdminActorInput): Promise<PlatformAdministratorView> {
    const caller = assertActor(actor, PLATFORM_SCOPE)
    const { users, auth, protectedRole } = this.ready('reactivate')
    const id = readPlatformId(input)
    assertPlatformNotSelf(actor, id)
    const sweep = async (): Promise<void> => await auth.revokeAllPlatformSessions(id)
    return await this.audited('platform.admin.reactivated', caller, id, undefined, async () => {
      const row = await this.writeStatus(
        actor,
        users,
        id,
        this.statuses.active,
        protectedRole,
        sweep
      )
      return { view: await this.read(users, id), unchanged: row.status === this.statuses.active }
    })
  }

  /**
   * Ends every session of an administrator and the access tokens already issued. A caller may end its own.
   *
   * @param input - `{ id }`.
   * @param actor - A system caller, or a platform administrator whose role includes the target's.
   * @returns The administrator.
   * @throws {@link AuthException} as {@link PlatformAdminActions.suspend}, without the write's refusals.
   */
  async revokeSessions(input: unknown, actor: AdminActorInput): Promise<PlatformAdministratorView> {
    const caller = assertActor(actor, PLATFORM_SCOPE)
    const { users, auth } = this.ready('revokeSessions')
    const id = readPlatformId(input)
    return await this.audited(
      'platform.admin.sessions_revoked',
      caller,
      id,
      undefined,
      async () => {
        const view = await this.read(users, id)
        assertPlatformOutranks(actor, view.role, this.hierarchy)
        await auth.revokeAllPlatformSessions(id)
        return { view }
      }
    )
  }

  /** `roles.platformHierarchy`; empty when the host configures none, so nothing is granted. */
  private get hierarchy(): Readonly<Record<string, readonly string[]>> {
    return this.options.roles.platformHierarchy ?? {}
  }

  /** What `action` still lacks, in the order it is reported, or `undefined` when nothing. */
  private absent(action: PlatformAction): string | undefined {
    const needs = needsOf(action)
    if (!this.options.platform.enabled || this.protectedRole === undefined) return 'platform'
    if (this.users === undefined) return 'repository'
    if (needs.method !== undefined && typeof Reflect.get(this.users, needs.method) !== 'function') {
      return needs.method
    }
    return needs.sessions && this.platformAuth === undefined ? 'platformAuth' : undefined
  }

  /** The parts `action` needs, or `501` naming the first it lacks, before anything is read or recorded. */
  private ready(action: PlatformAction): {
    users: IPlatformUserRepository
    auth: PlatformAuthService
    protectedRole: string
  } {
    const missing = this.absent(action)
    if (missing !== undefined) {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED, { missing: [missing] })
    }
    // `absent` found each part this action uses; one it does not use may still be undefined.
    return {
      users: this.users as IPlatformUserRepository,
      auth: this.platformAuth as PlatformAuthService,
      protectedRole: this.protectedRole as string
    }
  }

  /**
   * Writes `status` over the status and role the row was read with, for a row that is active or suspended.
   * `sweep`, when given, runs first on a row that is suspended, after the reach check and before the write.
   */
  private async writeStatus(
    actor: AdminActorInput,
    users: IPlatformUserRepository,
    id: string,
    status: string,
    protectedRole: string,
    sweep?: () => Promise<void>
  ): Promise<PlatformAdministratorView> {
    const update = users.updateStatusGuarded as NonNullable<
      IPlatformUserRepository['updateStatusGuarded']
    >
    return await this.guarded(
      actor,
      users,
      await this.read(users, id),
      'status_changed',
      async (held) => {
        // Any other status is one the host set for its own reason, and a repeat must never overwrite it.
        if (held.status !== this.statuses.active && held.status !== this.statuses.suspended) {
          throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
        }
        if (sweep !== undefined && held.status === this.statuses.suspended) await sweep()
        return await update.call(users, {
          userId: id,
          expectedStatus: held.status,
          expectedRole: held.role,
          status,
          protectedRole,
          blockedStatuses: this.blocked(held)
        })
      }
    )
  }

  /**
   * Runs `write` on the row, and on each row a lost race makes this re-read, checking the caller's reach
   * over every one of them. Answers the row the write that succeeded was made on.
   */
  private async guarded(
    actor: AdminActorInput,
    users: IPlatformUserRepository,
    first: PlatformAdministratorView,
    changed: 'role_changed' | 'status_changed',
    write: (row: PlatformAdministratorView) => Promise<string>
  ): Promise<PlatformAdministratorView> {
    let row = first
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
      assertPlatformOutranks(actor, row.role, this.hierarchy)
      const answer = await write(row)
      if (answer === 'ok') return row
      if (answer !== changed) throw refusal(answer)
      row = await this.read(users, row.id)
    }
    throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
  }

  private blocked(row: PlatformAdministratorView): readonly string[] {
    return blockedForDirectory(this.options.blockedStatuses, this.statuses, row.status)
  }

  /** Reads the administrator; the row must be the one asked for. */
  private async read(
    users: IPlatformUserRepository,
    id: string
  ): Promise<PlatformAdministratorView> {
    const found = await users.findById(id)
    if (found === null) throw new AuthException(AUTH_ERROR_CODES.USER_NOT_FOUND)
    const view = readAdministrator(found, viewPolicyOf(this.options))
    if (view.id !== id) throw new AuthException(AUTH_ERROR_CODES.INTERNAL)
    return view
  }

  /** Runs `run` between the audit events of `action`; the closing event says whether the write changed nothing. */
  private async audited(
    action: string,
    caller: AdminAuditActor,
    id: string,
    details: Record<string, string> | undefined,
    run: () => Promise<Outcome>
  ): Promise<PlatformAdministratorView> {
    const record = await this.audit.open({
      action,
      actor: caller,
      target: { type: 'platform_user', id },
      details
    })
    let done: Outcome
    try {
      done = await run()
    } catch (error) {
      await record.close('failed')
      throw error
    }
    await record.close(
      'succeeded',
      done.unchanged === undefined ? undefined : { unchanged: done.unchanged }
    )
    return done.view
  }
}
