/**
 * @fileoverview The administrative actions that end an account's lockout or its sessions.
 *
 * Each action reads the account, checks the actor outranks it, then calls the authentication service
 * that already owns the effect, between the audit events of the runner.
 *
 * @layer Admin
 */

import { Inject, Injectable } from '@nestjs/common'

import {
  AUTH_ERROR_CODES,
  AuthException,
  AuthService,
  BYMAX_AUTH_OPTIONS,
  SessionService
} from '@bymax-one/nest-auth'
import type { IUserRepository, ResolvedOptions } from '@bymax-one/nest-auth'

import { auditedRun, readSummary, readTargetRow, scopeOf } from './account-action-support'
import type { AccountRef } from './account-action-support'
import { invalid } from './account-admin-input'
import type { UnlockedRow } from './account-admin-rows'
import type { AdminUserSummary, SessionRevocationInput } from './account-admin.types'
import { assertOutranks } from './actor-reach'
import type { AdminActorInput } from './admin-actor'
import { AdminAuditRunner } from './admin-audit-runner'
import { BYMAX_AUTH_ADMIN_USERS } from './admin-options'

/** What these actions read of the authentication module's options. */
type SessionActionOptions = Pick<ResolvedOptions, 'roles' | 'blockedStatuses'>

/** A session hash: the lowercase hex SHA-256 of a refresh token. */
const SESSION_HASH = /^[0-9a-f]{64}$/

/** A session id: the first 8 characters of its hash, as `AdminSessionView.id` carries them. */
const SESSION_ID = /^[0-9a-f]{8}$/

/** The session an input names: its full hash, or the id a listing shows. Exactly one of the two. */
type SessionSelector = { sessionHash: string } | { sessionId: string }

/** Reads which session an input names, or refuses it when it names none or names it twice. */
function selectorOf(input: unknown): SessionSelector {
  const hash: unknown = Reflect.get(Object(input), 'sessionHash')
  const id: unknown = Reflect.get(Object(input), 'sessionId')
  if (id === undefined) {
    if (typeof hash !== 'string' || !SESSION_HASH.test(hash)) throw invalid()
    return { sessionHash: hash }
  }
  if (typeof hash === 'undefined') {
    if (typeof id !== 'string' || !SESSION_ID.test(id)) throw invalid()
    return { sessionId: id }
  }
  throw invalid()
}

/** The administrative actions that clear a lockout or end sessions. */
@Injectable()
export class AccountSessionActions {
  constructor(
    private readonly audit: AdminAuditRunner,
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: SessionActionOptions,
    @Inject(BYMAX_AUTH_ADMIN_USERS) private readonly users: IUserRepository
  ) {}

  /**
   * Clears an account's brute-force lockout. Clearing an account that is not locked changes nothing.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who must outrank the account's role.
   * @returns The account as it stands afterwards.
   */
  async unlock(ref: AccountRef, actor: AdminActorInput): Promise<AdminUserSummary> {
    const { tenantId, userId, caller } = scopeOf(ref, actor)
    return await auditedRun(
      this.audit,
      'auth.user.unlocked',
      caller,
      { tenantId, userId },
      undefined,
      async () => {
        const row = await this.target(actor, tenantId, userId)
        await this.auth.unlockAccount(row.email, tenantId)
        return await this.summary(tenantId, userId)
      }
    )
  }

  /**
   * Ends every session of an account and every access token it holds.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who must outrank the account's role.
   * @returns The account as it stands afterwards.
   */
  async revokeAll(ref: AccountRef, actor: AdminActorInput): Promise<AdminUserSummary> {
    const { tenantId, userId, caller } = scopeOf(ref, actor)
    return await auditedRun(
      this.audit,
      'auth.user.sessions_revoked',
      caller,
      { tenantId, userId },
      undefined,
      async () => {
        await this.target(actor, tenantId, userId)
        await this.auth.revokeAllSessions({ userId, tenantId })
        return await this.summary(tenantId, userId)
      }
    )
  }

  /**
   * Ends one session of an account, as the account's own `DELETE /sessions/:id` does: a session whose
   * record names no family also ends every access token of the account.
   *
   * @param ref - The tenant and the account.
   * @param actor - The caller, who must outrank the account's role.
   * @param input - Exactly one of `sessionId`, the `id` of an `AdminSessionView`, or `sessionHash`, the
   *   64-character hash a session listing of the owner side reports. Both or neither is `auth.validation`.
   *   A `sessionId` needs `sessions.enabled`: nothing lists the sessions without it, so every `sessionId`
   *   answers `auth.session_not_found`, a live session included.
   * @returns The account as it stands afterwards.
   * @throws {@link AuthException} `auth.session_not_found` when the account owns no such session (a `sessionId` goes stale when the
   *   session refreshes: read the account again and use the new id),
   *   `auth.account_state_conflict` when two of its sessions share the `sessionId` (neither is ended).
   */
  async revokeOne(
    ref: AccountRef,
    actor: AdminActorInput,
    input: SessionRevocationInput
  ): Promise<AdminUserSummary> {
    const selector = selectorOf(input)
    const { tenantId, userId, caller } = scopeOf(ref, actor)
    return await auditedRun(
      this.audit,
      'auth.user.session_revoked',
      caller,
      { tenantId, userId },
      undefined,
      async () => {
        await this.target(actor, tenantId, userId)
        const sessionHash =
          'sessionHash' in selector
            ? selector.sessionHash
            : await this.hashOf(selector.sessionId, tenantId, userId)
        await this.sessions.revokeOtherSession({ userId, tenantId, sessionHash })
        return await this.summary(tenantId, userId)
      }
    )
  }

  /** The hash of the one session of this account that shows `id`; a listing fault is not a missing session. */
  private async hashOf(id: string, tenantId: string, userId: string): Promise<string> {
    const named = (await this.sessions.listSessions({ userId, tenantId })).filter(
      (session) => session.id === id
    )
    const [only, ...rest] = named
    if (only === undefined) throw new AuthException(AUTH_ERROR_CODES.SESSION_NOT_FOUND)
    if (rest.length > 0) throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
    return only.sessionHash
  }

  private async target(
    actor: AdminActorInput,
    tenantId: string,
    userId: string
  ): Promise<UnlockedRow> {
    const row = await readTargetRow(this.users, this.options.blockedStatuses, tenantId, userId)
    assertOutranks(actor, row.role, this.options.roles.hierarchy)
    return row
  }

  private summary(tenantId: string, userId: string): Promise<AdminUserSummary> {
    return readSummary(this.users, this.auth, this.options.blockedStatuses, tenantId, userId)
  }
}
