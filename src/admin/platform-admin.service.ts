/**
 * The administrative surface of the platform plane: who may sign in to the operator's own console.
 *
 * Layer: service.
 *
 * Reads and one write, every one of them but `describeConfig()` taking the caller as an argument and
 * refusing a caller of the wrong plane. `describeConfig()` takes no actor and shows role and status
 * names, so the host decides who may see it. There is no HTTP route: the write is for a bootstrap script
 * or an operator console that the host protects itself, because a route that creates the most privileged
 * identity unauthenticated is a takeover primitive. The password goes through the library's own policy
 * and hash, and appears in no log, no audit detail and no error the caller receives.
 */
import { Inject, Injectable, Logger, Optional } from '@nestjs/common'

import {
  AUTH_ERROR_CODES,
  AuthException,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_PLATFORM_PASSWORD_PREPARER
} from '@bymax-one/nest-auth'
import type {
  CreatePlatformUserData,
  IPlatformPasswordPreparer,
  IPlatformUserRepository,
  ResolvedOptions
} from '@bymax-one/nest-auth'

import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from './account-admin-input'
import { assertActor, assertPlatformRoleWithinReach } from './admin-actor'
import type { AdminActor, AdminActorInput, SystemActor } from './admin-actor'
import { AdminAuditRunner } from './admin-audit-runner'
import type { AdminAuditRecord } from './admin-audit-runner'
import { assertActiveIsNotBlocked, assertSuspendedIsBlocked } from './admin-options'
import type { AdminStatuses } from './admin-options'
import { PlatformAdminActions } from './platform-admin-actions'
import { PlatformAdminCredentials } from './platform-admin-credentials'
import { readCreateInput, readPlatformId, readPlatformPage } from './platform-admin-input'
import type {
  ChangeOwnPasswordInput,
  CreatePlatformAdministratorInput,
  PlatformAdministratorListInput,
  SetPlatformAdministratorPasswordInput
} from './platform-admin-input'
import {
  BYMAX_AUTH_ADMIN_PLATFORM_PROTECTED_ROLE,
  BYMAX_AUTH_ADMIN_PLATFORM_STATUSES,
  BYMAX_AUTH_ADMIN_PLATFORM_USERS
} from './platform-admin-options'
import {
  readAdministrator,
  readAdministratorCounts,
  readAdministratorPage,
  viewPolicyOf
} from './platform-admin-rows'
import type { AdministratorViewPolicy } from './platform-admin-rows'
import type {
  PlatformAdminConfig,
  PlatformAdministratorCounts,
  PlatformAdministratorCreated,
  PlatformAdministratorPage,
  PlatformAdministratorView
} from './platform-admin.types'
import { finishedCreate } from './platform-user-writes'

/** What the platform administration reads of the authentication module's options. */
type PlatformOptions = Pick<ResolvedOptions, 'roles' | 'platform' | 'blockedStatuses'>

/** Only a platform administrator or a named system caller reaches this surface. */
const SCOPE = { platformOnly: true, system: true } as const

/** What the repository answered to a create, before it is projected. */
interface StoredRow {
  created: boolean
  row: unknown
  /** The guard's refusal of a row the host had already stored; the caller still receives it. */
  unreadable?: unknown
}

/** The id of a row that cannot be projected, when it holds a non-empty string. */
function idOf(row: unknown): { id?: string } {
  try {
    // A primitive has no `id`, and `null` is the one value that cannot be read through.
    const id = (row as { id?: unknown } | null)?.id
    return typeof id === 'string' && id !== '' ? { id } : {}
  } catch {
    // A host row may throw from the accessor; the audit must still close, so the id is left out.
    return {}
  }
}

type Method = 'findById' | 'findByEmail' | 'list' | 'count' | 'create'

/** The administrative reads and the create on platform administrators. */
@Injectable()
export class PlatformAdminService {
  private readonly logger = new Logger('BymaxAuthAdmin')

  constructor(
    private readonly audit: AdminAuditRunner,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: PlatformOptions,
    @Inject(BYMAX_AUTH_ADMIN_PLATFORM_STATUSES) private readonly statuses: AdminStatuses,
    @Inject(BYMAX_AUTH_PLATFORM_PASSWORD_PREPARER)
    private readonly passwords: IPlatformPasswordPreparer,
    private readonly actions: PlatformAdminActions,
    private readonly credentials: PlatformAdminCredentials,
    @Optional()
    @Inject(BYMAX_AUTH_ADMIN_PLATFORM_USERS)
    private readonly users?: IPlatformUserRepository,
    @Optional()
    @Inject(BYMAX_AUTH_ADMIN_PLATFORM_PROTECTED_ROLE)
    private readonly protectedRole?: string
  ) {
    // A suspension that leaves the account able to sign in is not one; only a bound repository can suspend.
    if (users !== undefined && options.platform.enabled) {
      assertSuspendedIsBlocked(statuses, options.blockedStatuses, 'platform.statuses')
      assertActiveIsNotBlocked(statuses, options.blockedStatuses, 'platform.statuses')
    }
  }

  private get policy(): AdministratorViewPolicy {
    return viewPolicyOf(this.options)
  }

  /**
   * Reports what this deployment can do on the platform plane.
   *
   * @returns Which optional repository methods are implemented, the page bounds, the status names and
   *   the platform roles. It carries no secret.
   */
  describeConfig(): PlatformAdminConfig {
    const users = this.users
    const canList = typeof users?.list === 'function'
    const canCount = typeof users?.count === 'function'
    const canCreate = typeof users?.create === 'function'
    const canChangeRole = this.actions.can('changeRole')
    const canSuspend = this.actions.can('suspend')
    const canReactivate = this.actions.can('reactivate')
    const canRevokeSessions = this.actions.can('revokeSessions')
    return {
      isPlatformEnabled: this.options.platform.enabled,
      isRepositoryConfigured: users !== undefined,
      isManagementConfigured:
        this.options.platform.enabled &&
        canList &&
        canCount &&
        canCreate &&
        canChangeRole &&
        canSuspend &&
        canReactivate &&
        canRevokeSessions,
      canList,
      canCount,
      canCreate,
      canChangeRole,
      canSuspend,
      canReactivate,
      canRevokeSessions,
      canResetMfa: this.credentials.can('resetMfa'),
      canSetPassword: this.credentials.can('setPassword'),
      canChangeOwnPassword: this.credentials.can('changeOwnPassword'),
      mfa: this.options.platform.mfa,
      checkStatus: this.options.platform.checkStatus,
      maxPageSize: MAX_PAGE_SIZE,
      defaultPageSize: DEFAULT_PAGE_SIZE,
      statuses: { ...this.statuses },
      protectedRole: this.protectedRole ?? null,
      roles: Object.keys(this.options.roles.platformHierarchy ?? {})
    }
  }

  /**
   * Lists platform administrators, newest first.
   *
   * @param params - Optional `query`, `statuses` (never empty), `cursor` and `limit` (1..100, default 25).
   * @param actor - A platform administrator or a system caller.
   * @returns One page and the cursor of the next.
   * @throws {@link AuthException} `auth.forbidden`, `auth.validation`, `auth.feature_not_configured`
   *   when the repository has no `list`, `auth.internal` for a malformed answer.
   *   A named parameter (`query`, `statuses`, `cursor`, `limit`) that is an own accessor or an inherited value is refused with `auth.validation`, and the getter never runs.
   */
  async listAdministrators(
    params: PlatformAdministratorListInput | undefined,
    actor: AdminActorInput
  ): Promise<PlatformAdministratorPage> {
    assertActor(actor, SCOPE)
    const list = this.requireMethod('list', (users) => users.list)
    const page = readPlatformPage(params)
    return readAdministratorPage(await list(page), page.limit, this.policy)
  }

  /**
   * Counts every platform administrator.
   *
   * @param actor - A platform administrator or a system caller.
   * @returns The total and the tallies by status and by role.
   * @throws {@link AuthException} as {@link PlatformAdminService.listAdministrators}.
   */
  async countAdministrators(actor: AdminActorInput): Promise<PlatformAdministratorCounts> {
    assertActor(actor, SCOPE)
    const count = this.requireMethod('count', (users) => users.count)
    return readAdministratorCounts(await count())
  }

  /**
   * Reads one platform administrator.
   *
   * @param input - `{ id }`, the administrator's id.
   * @param actor - A platform administrator or a system caller.
   * @returns The safe view.
   * @throws {@link AuthException} `auth.user_not_found` when there is none, plus the refusals of
   *   {@link PlatformAdminService.listAdministrators}.
   */
  async getAdministrator(
    input: { id: string },
    actor: AdminActorInput
  ): Promise<PlatformAdministratorView> {
    assertActor(actor, SCOPE)
    const findById = this.requireMethod('findById', (users) => users.findById)
    const row = await findById(readPlatformId(input))
    if (row === null) throw new AuthException(AUTH_ERROR_CODES.USER_NOT_FOUND)
    return readAdministrator(row, this.policy)
  }

  /**
   * Creates a platform administrator, or answers the one that already holds the e-mail.
   *
   * The refusals that need no audit and no hash come first: the caller, the repository's `create`, the
   * input and the role's reach. Then `requested` is recorded, the password is checked against the
   * policy and hashed, and the row is stored with `statuses.active` and no second factor. A taken
   * e-mail changes nothing and answers `created: false` with the existing row, whatever else was passed.
   *
   * @param input - E-mail, name, password and a role of `roles.platformHierarchy`.
   * @param actor - A system caller, or a platform administrator whose role includes `input.role`.
   * @returns Whether this call stored the row, and the row.
   * @throws {@link AuthException} `auth.feature_not_configured`, `auth.forbidden`, `auth.validation`,
   *   `auth.password_compromised`, `auth.audit_unavailable` without an `onAdminAction` hook,
   *   `auth.audit_failed`, `auth.internal` for a row the repository answered that cannot be read (after a
   *   create, the account may exist).
   */
  async createAdministrator(
    input: CreatePlatformAdministratorInput,
    actor: AdminActorInput
  ): Promise<PlatformAdministratorCreated> {
    const caller = assertActor(actor, SCOPE)
    const create = this.requireMethod('create', (users) => users.create)
    // Asked before anything is hashed or recorded: a taken e-mail needs it after the store refuses.
    const findByEmail = this.requireMethod('findByEmail', (users) => users.findByEmail)
    const hierarchy = this.options.roles.platformHierarchy ?? {}
    const wanted = readCreateInput(input, hierarchy)
    assertPlatformRoleWithinReach(actor, wanted.role, hierarchy)
    const record = await this.audit.open({
      action: 'platform.admin.create',
      actor: caller,
      target: { type: 'platform_user' },
      details: { role: wanted.role }
    })
    let stored: StoredRow
    try {
      const data: CreatePlatformUserData = {
        email: wanted.email,
        name: wanted.name,
        passwordHash: await this.passwords.prepare(wanted.password, 'password'),
        role: wanted.role,
        status: this.statuses.active
      }
      stored = await this.store(create, findByEmail, data)
    } catch (error) {
      await record.close('failed')
      throw error
    }
    return this.conclude(record, stored)
  }

  /**
   * Changes an administrator's role and ends the access tokens that carry the old one.
   *
   * @param input - `{ id, role }`.
   * @param actor - A system caller, or a platform administrator other than the target whose role includes
   *   the target's current role and the new one.
   * @returns The administrator afterwards.
   * @throws {@link AuthException} see {@link PlatformAdminActions.changeRole}.
   */
  async changeAdministratorRole(
    input: unknown,
    actor: AdminActorInput
  ): Promise<PlatformAdministratorView> {
    return await this.actions.changeRole(input, actor)
  }

  /**
   * Suspends an administrator and ends its sessions.
   *
   * @param input - `{ id, reason? }`.
   * @param actor - A system caller, or a platform administrator other than the target whose role includes the target's.
   * @returns The administrator afterwards.
   * @throws {@link AuthException} see {@link PlatformAdminActions.suspend}.
   */
  async suspendAdministrator(
    input: unknown,
    actor: AdminActorInput
  ): Promise<PlatformAdministratorView> {
    return await this.actions.suspend(input, actor)
  }

  /**
   * Reactivates a suspended administrator, ending its sessions first.
   *
   * @param input - `{ id }`.
   * @param actor - A system caller, or a platform administrator other than the target whose role includes the target's.
   * @returns The administrator afterwards.
   * @throws {@link AuthException} see {@link PlatformAdminActions.reactivate}.
   */
  async reactivateAdministrator(
    input: unknown,
    actor: AdminActorInput
  ): Promise<PlatformAdministratorView> {
    return await this.actions.reactivate(input, actor)
  }

  /**
   * Ends every session of an administrator and the access tokens already issued.
   *
   * @param input - `{ id }`.
   * @param actor - A system caller, or a platform administrator whose role includes the target's.
   * @returns The administrator.
   * @throws {@link AuthException} see {@link PlatformAdminActions.revokeSessions}.
   */
  async revokeAdministratorSessions(
    input: unknown,
    actor: AdminActorInput
  ): Promise<PlatformAdministratorView> {
    return await this.actions.revokeSessions(input, actor)
  }

  /**
   * Removes an administrator's second factor and ends every one of its sessions.
   *
   * @param input - `{ id }`.
   * @param actor - A system caller, or a platform administrator other than the target whose role includes the target's.
   * @returns The administrator afterwards.
   * @throws {@link AuthException} see {@link PlatformAdminCredentials.resetMfa}.
   */
  async resetAdministratorMfa(
    input: unknown,
    actor: AdminActorInput
  ): Promise<PlatformAdministratorView> {
    return await this.credentials.resetMfa(input, actor)
  }

  /**
   * Sets an administrator's password and ends every one of its sessions. For the system caller only.
   *
   * @param input - `{ id, password }`.
   * @param actor - A system caller.
   * @throws {@link AuthException} see {@link PlatformAdminCredentials.setPassword}.
   */
  async setAdministratorPassword(
    input: SetPlatformAdministratorPasswordInput,
    actor: SystemActor
  ): Promise<void> {
    await this.credentials.setPassword(input, actor)
  }

  /**
   * Changes the calling administrator's own password after it proves the current one, and ends every
   * other session and the caller's current access token.
   *
   * @param input - `{ currentPassword, newPassword, sid? }`.
   * @param actor - A platform administrator.
   * @throws {@link AuthException} see {@link PlatformAdminCredentials.changeOwnPassword}.
   */
  async changeOwnPassword(input: ChangeOwnPasswordInput, actor: AdminActor): Promise<void> {
    await this.credentials.changeOwnPassword(input, actor)
  }

  /**
   * Projects what the store answered and closes the audit record. This holds for a host that follows the
   * port: its `create` throws when the e-mail is taken, so a `create` that resolved means the account exists,
   * whether the guard refused to copy the row (`unreadable`) or the projection faults on it. The audit then
   * says created, with the id only when the host's row held one, and the caller still gets the fault. A host
   * that resolves `null` for a taken e-mail instead is audited `created: true` with no id; the library cannot
   * tell the two apart, and that is accepted. After a create the host refused nothing was made, so the same
   * fault closes as failed.
   */
  private async conclude(
    record: AdminAuditRecord,
    stored: StoredRow
  ): Promise<PlatformAdministratorCreated> {
    if (stored.unreadable !== undefined) {
      await record.close('succeeded', { created: stored.created, ...idOf(stored.row) })
      throw stored.unreadable
    }
    let administrator: PlatformAdministratorView
    try {
      administrator = readAdministrator(stored.row, this.policy)
    } catch (error) {
      if (stored.created) await record.close('succeeded', { created: true, ...idOf(stored.row) })
      else await record.close('failed')
      throw error
    }
    await record.close('succeeded', { created: stored.created, id: administrator.id })
    // The log guard takes literal text only, so the id travels in the audit event and the line says which outcome.
    if (stored.created) this.logger.log('AUTH_PLATFORM_ADMIN_CREATE created=true')
    else this.logger.log('AUTH_PLATFORM_ADMIN_CREATE created=false')
    return { created: stored.created, administrator }
  }

  private async store(
    create: NonNullable<IPlatformUserRepository['create']>,
    findByEmail: IPlatformUserRepository['findByEmail'],
    data: CreatePlatformUserData
  ): Promise<StoredRow> {
    try {
      return { created: true, row: await create(data) }
    } catch (error) {
      // The host stored the row and the guard refused to copy it: the account exists, so the audit says so.
      const done = finishedCreate(data)
      if (done.finished) return { created: true, row: done.row, unreadable: error }
      if (!(error instanceof AuthException) || !isTaken(error)) throw error
    }
    // A row that vanished between the refusal and this read is `null`, which the projection faults on.
    return { created: false, row: await findByEmail(data.email) }
  }

  private requireRepository(): IPlatformUserRepository {
    if (this.users === undefined) {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED, { missing: ['repository'] })
    }
    return this.users
  }

  /** The repository's method, bound; no repository is `501` naming it, a missing method `501` naming that. */
  private requireMethod<F extends (...args: never[]) => unknown>(
    name: Method,
    pick: (users: IPlatformUserRepository) => F | undefined
  ): F {
    const users = this.requireRepository()
    const method = pick(users)
    if (typeof method !== 'function') {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED, { missing: [name] })
    }
    return method.bind(users) as F
  }
}

/** Whether the repository refused the create because the address is already held. */
function isTaken(error: AuthException): boolean {
  const body = error.getResponse() as { error: { code: unknown } }
  return body.error.code === AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS
}
