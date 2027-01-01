/**
 * @fileoverview The writes on one platform administrator's credentials: reset the second factor, set a
 * password, and change the caller's own password.
 *
 * Each runs between the audit events of its own action, after every refusal that needs no record: the
 * plane and the parts it needs (`501`), the caller and the input. A password never reaches a log line, an
 * audit event or an error. A write that failed after it was made closes as `failed`, and a repeat of a
 * reset or a set completes it, because both end every session again.
 *
 * @layer Admin
 */

import { Inject, Injectable, Optional } from '@nestjs/common'

import {
  AUTH_ERROR_CODES,
  AuthException,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_PLATFORM_PASSWORD_PREPARER,
  MfaService,
  PlatformAuthService,
  ReauthenticationService
} from '@bymax-one/nest-auth'
import type {
  IPlatformPasswordPreparer,
  IPlatformUserRepository,
  ResolvedOptions
} from '@bymax-one/nest-auth'

import { assertActor } from './admin-actor'
import type { AdminActorInput } from './admin-actor'
import { AdminAuditRunner } from './admin-audit-runner'
import {
  PLATFORM_SCOPE,
  assertPlatformNotSelf,
  assertPlatformOutranks,
  assertSystemCaller,
  ownIdOf
} from './platform-actor-reach'
import { readOwnPasswordChange, readPasswordSet, readPlatformId } from './platform-admin-input'
import type { ChangeOwnPasswordInput } from './platform-admin-input'
import { BYMAX_AUTH_ADMIN_PLATFORM_USERS } from './platform-admin-options'
import { viewPolicyOf } from './platform-admin-rows'
import { auditedWrite, readStored } from './platform-admin-support'
import type { PlatformAdministratorView } from './platform-admin.types'

/** What the credential writes read of the authentication module's options. */
type CredentialOptions = Pick<ResolvedOptions, 'roles' | 'platform' | 'blockedStatuses'>

/** The writes this class makes, each needing a different part of the deployment. */
export type PlatformCredentialAction = 'resetMfa' | 'setPassword' | 'changeOwnPassword'

/** The parts a write needs, in the order a missing one is reported. */
interface Parts {
  users: IPlatformUserRepository
  mfa: MfaService
  auth: PlatformAuthService
  reauth: ReauthenticationService
}

/** The credential writes on platform administrators. */
@Injectable()
export class PlatformAdminCredentials {
  constructor(
    private readonly audit: AdminAuditRunner,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: CredentialOptions,
    @Inject(BYMAX_AUTH_PLATFORM_PASSWORD_PREPARER)
    private readonly passwords: IPlatformPasswordPreparer,
    @Optional()
    @Inject(BYMAX_AUTH_ADMIN_PLATFORM_USERS)
    private readonly users?: IPlatformUserRepository,
    @Optional() @Inject(MfaService) private readonly mfa?: MfaService,
    @Optional() @Inject(PlatformAuthService) private readonly platformAuth?: PlatformAuthService,
    @Optional()
    @Inject(ReauthenticationService)
    private readonly reauth?: ReauthenticationService
  ) {}

  /**
   * Whether `action` would not answer `501 auth.feature_not_configured` on this deployment.
   *
   * @param action - The write.
   * @returns `true` when the plane, the repository and the services the write needs are all there.
   */
  can(action: PlatformCredentialAction): boolean {
    return this.absent(action) === undefined
  }

  /**
   * Removes an administrator's second factor and ends every one of its sessions, enrolled or not.
   *
   * An administrator whose status is blocked is refused by the second-factor service: its factor stays and
   * no session ends, so reactivate it first. The reach rule is checked once, on the row read before the clear.
   *
   * @param input - `{ id }`.
   * @param actor - A system caller, or a platform administrator other than the target whose role includes the target's.
   * @returns The administrator afterwards.
   * @throws {@link AuthException} `auth.feature_not_configured` naming the first missing part (`findById`,
   *   `updateMfa` or `mfa`), `auth.forbidden`, `auth.insufficient_role`, `auth.validation`,
   *   `auth.user_not_found`, the blocked-status codes of the account, `auth.mfa_state_conflict` and the audit refusals.
   */
  async resetMfa(input: unknown, actor: AdminActorInput): Promise<PlatformAdministratorView> {
    const caller = assertActor(actor, PLATFORM_SCOPE)
    const { users, mfa } = this.ready('resetMfa')
    const id = readPlatformId(input)
    assertPlatformNotSelf(actor, id)
    return await auditedWrite(
      this.audit,
      'platform.admin.mfa_reset',
      caller,
      id,
      undefined,
      async () => {
        const { view } = await readStored(users, id, viewPolicyOf(this.options))
        assertPlatformOutranks(actor, view.role, this.options.roles.platformHierarchy ?? {})
        await mfa.resetMfa(id, 'platform')
        return { value: (await readStored(users, id, viewPolicyOf(this.options))).view }
      }
    )
  }

  /**
   * Replaces an administrator's password and ends every one of its sessions. For the system caller only,
   * so it is the recovery of an account whose owner cannot sign in; no role reach applies.
   *
   * The login lockout counter is not cleared: an account locked by failed attempts stays locked until
   * its window ends.
   *
   * @param input - `{ id, password }`.
   * @param actor - A system caller.
   * @throws {@link AuthException} `auth.feature_not_configured`, `auth.forbidden` for every other caller,
   *   `auth.validation`, `auth.user_not_found`, `auth.password_compromised`, `auth.audit_unavailable`
   *   without an `onAdminAction` hook (before the password is hashed) and the audit refusals.
   */
  async setPassword(input: unknown, actor: AdminActorInput): Promise<void> {
    const caller = assertActor(actor, PLATFORM_SCOPE)
    assertSystemCaller(actor)
    const { users, auth } = this.ready('setPassword')
    const { id, password } = readPasswordSet(input)
    await auditedWrite(
      this.audit,
      'platform.admin.password_set',
      caller,
      id,
      undefined,
      async () => {
        await readStored(users, id, viewPolicyOf(this.options))
        await users.updatePassword(id, await this.passwords.prepare(password, 'password'))
        await auth.revokeAllPlatformSessions(id)
        return { value: undefined }
      }
    )
  }

  /**
   * Changes the calling administrator's own password, after it proves the current one, and ends every
   * other session. The caller's current access token ends too, since the token epoch is per
   * administrator; its refresh session stays, so the client's next refresh continues.
   *
   * When the new password was stored and a later step failed, the new password is already the current one.
   *
   * @param input - `{ currentPassword, newPassword, sid? }`. `sid` is the refresh family of the caller's
   *   session, from its verified access token; absent or unmatched, every session ends.
   * @param actor - A platform administrator; the target is itself.
   * @throws {@link AuthException} `auth.feature_not_configured`, `auth.forbidden` for any other caller or
   *   a blocked account, `auth.validation`, `auth.invalid_credentials` for a wrong current password,
   *   `auth.account_locked`, `auth.password_compromised`, `auth.user_not_found` and
   *   `auth.account_state_conflict` when the password was replaced or the account removed while the new hash
   *   was made, and the audit refusals.
   *   A named parameter (`sid`) that is an own accessor or an inherited value is refused with `auth.validation`, and the getter never runs.
   */
  async changeOwnPassword(input: unknown, actor: AdminActorInput): Promise<void> {
    const caller = assertActor(actor, {})
    const { users, auth, reauth } = this.ready('changeOwnPassword')
    const wanted = readOwnPasswordChange(input)
    const id = ownIdOf(actor)
    await auditedWrite(
      this.audit,
      'platform.admin.password_changed',
      caller,
      id,
      undefined,
      async () => {
        const { view, row } = await readStored(users, id, viewPolicyOf(this.options))
        if (view.isBlocked) throw new AuthException(AUTH_ERROR_CODES.FORBIDDEN)
        const proved = await this.prove(reauth, id, row, wanted)
        const next = await this.passwords.prepare(wanted.newPassword, 'newPassword')
        await this.assertUnchanged(users, id, proved)
        await users.updatePassword(id, next)
        await auth.revokeOtherPlatformSessions(id, wanted.sid)
        return { value: undefined }
      }
    )
  }

  /**
   * Reads the row again once the new hash exists: hashing and the breach check take long enough for a
   * recovery or a suspension to finish, and writing then would undo it. The port has no compare-and-set,
   * so a write landing between this read and the update is not detected.
   */
  private async assertUnchanged(
    users: IPlatformUserRepository,
    id: string,
    proved: string
  ): Promise<void> {
    const { view, row } = await readStored(users, id, viewPolicyOf(this.options))
    if (view.isBlocked) throw new AuthException(AUTH_ERROR_CODES.FORBIDDEN)
    if ((row as { passwordHash?: unknown }).passwordHash !== proved) {
      throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
    }
  }

  /** Proves the current password and answers the hash it was proved against; no hash is a wrong password. */
  private async prove(
    reauth: ReauthenticationService,
    id: string,
    row: unknown,
    wanted: ChangeOwnPasswordInput
  ): Promise<string> {
    const hash = (row as { passwordHash?: unknown }).passwordHash
    if (typeof hash !== 'string' || hash === '') {
      throw new AuthException(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
    }
    await reauth.assertReauthenticated(
      'platform',
      id,
      hash,
      wanted.currentPassword,
      undefined,
      wanted.sid
    )
    return hash
  }

  /** What `action` still lacks, in the order it is reported, or `undefined` when nothing. */
  private absent(action: PlatformCredentialAction): string | undefined {
    if (!this.options.platform.enabled) return 'platform'
    if (this.users === undefined) return 'repository'
    if (typeof Reflect.get(this.users, 'findById') !== 'function') return 'findById'
    const write = action === 'resetMfa' ? 'updateMfa' : 'updatePassword'
    if (typeof Reflect.get(this.users, write) !== 'function') return write
    if (action === 'resetMfa') return this.mfa === undefined ? 'mfa' : undefined
    if (this.platformAuth === undefined) return 'platformAuth'
    if (action === 'changeOwnPassword' && this.reauth === undefined) return 'reauthentication'
    return undefined
  }

  /** The parts `action` needs, or `501` naming the first it lacks, before anything is read or recorded. */
  private ready(action: PlatformCredentialAction): Parts {
    const missing = this.absent(action)
    if (missing !== undefined) {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED, { missing: [missing] })
    }
    // `absent` found each part this action uses; one it does not use may still be undefined.
    return {
      users: this.users as IPlatformUserRepository,
      mfa: this.mfa as MfaService,
      auth: this.platformAuth as PlatformAuthService,
      reauth: this.reauth as ReauthenticationService
    }
  }
}
