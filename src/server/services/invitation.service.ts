import { Inject, Injectable, Logger, Optional } from '@nestjs/common'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { generateSecureToken, hmacSha256, sha256 } from '../crypto/secure-token'
import type { AcceptInvitationDto } from '../dto/accept-invitation.dto'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import type { AuthResult } from '../interfaces/auth-result.interface'
import type { IEmailProvider } from '../interfaces/email-provider.interface'
import type {
  AuthUser,
  IUserRepository,
  SafeAuthUser
} from '../interfaces/user-repository.interface'
import { logEvent } from '../observability/log-event'
import { AuthRedisService } from '../redis/auth-redis.service'
import { publishInvitation } from '../redis/publish-invitation.script'
import type { InvitationPublication } from '../redis/publish-invitation.script'
import { releaseIndex } from '../redis/release-index.script'
import { withdrawInvitation } from '../redis/withdraw-invitation.script'
import { assertAccountUsable } from '../utils/assert-not-blocked'
import { assertTenantUsable } from '../utils/assert-tenant-usable'
import { AuthHooksRef } from '../utils/auth-hooks-ref'
import { hasOwn, parseJson, stringifyJson } from '../utils/captured-builtins'
import { redactedChannelError } from '../utils/describe-error'
import { toAccountView } from '../utils/mfa-safe-user'
import { normalizeEmail } from '../utils/normalize-email'
import { assertRootIsStandard } from '../utils/object-prototype-guard'
import { recordRegistered, recordSignedIn } from '../utils/record-sign-in'
import { hasRole } from '../utils/roles.util'
import { runDetached } from '../utils/run-detached'
import { sanitizeHeaders } from '../utils/sanitize-headers'
import { checked, pinned, PinnedAll, started } from '../utils/settle'
import { AuthEventsRecorder } from './auth-events.recorder'
import { isStoredInvitation, type StoredInvitation } from './invitation-record'
import { PasswordService } from './password.service'
import { SessionService } from './session.service'
import { TenantGateService } from './tenant-gate.service'
import { CREDENTIAL_PROVED, TokenManagerService } from './token-manager.service'

/**
 * How many times a supersede re-derives its approval before giving up.
 *
 * The rank check and the publish are separate round trips, so a concurrent invite for the
 * same address can move the record between them. Re-deriving is the right answer — the
 * contention is between two legitimate inviters — but an unbounded retry turns a hot address
 * into an unbounded loop, so the budget is small and exceeding it is refused.
 */
const SUPERSEDE_ATTEMPTS = 3

/** How often a revoke reads an address again when its invitation is replaced under it. */
const REVOKE_ATTEMPTS = 3

/**
 * Manages tenant invitation flows — creating and accepting invitations.
 *
 * @remarks
 * Invitation tokens are generated with `generateSecureToken(32)` (64 hex chars),
 * stored in Redis under `inv:{sha256(token)}` with a configured TTL, and consumed
 * atomically (single-use) via `AuthRedisService.getdel()` when accepted. The raw
 * token is never persisted server-side — only the SHA-256 hash is kept as the key.
 *
 * Role authorization is validated in `invite()` using `hasRole()` from
 * `roles.util.ts` — the inviter cannot invite a role higher than their own.
 *
 * @example
 * ```typescript
 * // Inviting a new member (inviter must hold a role >= 'member')
 * await invitationService.invite(inviterUserId, 'new@example.com', 'member', tenantId)
 *
 * // Accepting an invitation
 * await invitationService.acceptInvitation(dto, ip, userAgent, headers)
 * ```
 *
 * @layer Service
 */

@PinnedAll()
@Injectable()
export class InvitationService {
  private readonly logger = new Logger(InvitationService.name)

  constructor(
    @Inject(GUARDED_USER_REPOSITORY) private readonly userRepo: IUserRepository,
    @Inject(BYMAX_AUTH_EMAIL_PROVIDER) private readonly emailProvider: IEmailProvider,
    @Inject(AuthHooksRef) private readonly hooksRef: AuthHooksRef,
    @Inject(AuthRedisService) private readonly redis: AuthRedisService,
    @Inject(PasswordService) private readonly passwordService: PasswordService,
    @Inject(SessionService) private readonly sessionService: SessionService,
    @Inject(TokenManagerService) private readonly tokenManager: TokenManagerService,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions,
    @Inject(AuthEventsRecorder)
    @Optional()
    private readonly events: AuthEventsRecorder | null = null,
    @Inject(TenantGateService)
    @Optional()
    private readonly tenantGate: TenantGateService | null = null
  ) {}

  /**
   * Asks the tenant gate about the tenant of an invitation, without spending the invitation.
   *
   * The record is read with a plain `GET`, so only `consumeInvitation` spends it, and that step
   * refuses a missing or unreadable record, which is not judged here. With the gate off nothing is read.
   *
   * @param tokenKey - The Redis key of the invitation.
   * @throws The gate's tenant refusal in `enforce`.
   */
  private async assertInvitedTenantUsable(tokenKey: string): Promise<void> {
    if (this.options.tenants.mode === 'off') return
    const raw = await pinned(this.redis.get(tokenKey))
    const invitation = raw ? this.parseInvitation(raw) : null
    if (invitation === null) return
    await pinned(assertTenantUsable(this.options, this.tenantGate, invitation.tenantId))
  }

  /** The host's hooks, read from the module's binding when a hook is needed. */
  private get hooks(): IAuthHooks | null {
    return this.hooksRef.get()
  }

  // ---------------------------------------------------------------------------
  // invite()
  // ---------------------------------------------------------------------------

  /**
   * Creates an invitation for `email` to join `tenantId` with `role`.
   *
   * Authorization sequence:
   * 1. Validates that `role` exists in `roles.hierarchy`.
   * 2. Fetches the inviter and verifies that `inviter.role >= role` via `hasRole()`.
   * 3. Generates a 32-byte (64 hex char) secure token, stores `inv:{sha256(token)}`
   *    in Redis with the configured TTL, and emails the raw token to the invitee.
   *    The raw token is passed as `inviteToken` in `InviteData` — the `IEmailProvider`
   *    implementation is responsible for constructing the full accept URL.
   *
   * @param inviterUserId - Internal ID of the authenticated user sending the invite.
   * @param email - Email address to invite. Normalized to lowercase at this boundary.
   * @param role - Role to assign upon acceptance.
   * @param tenantId - Tenant the invitee will join.
   * @param tenantName - Optional display name for the tenant in the invitation email.
   *   Falls back to `tenantId` when not provided.
   * @throws `ForbiddenException` with `INSUFFICIENT_ROLE` when the role is unknown
   *   or the inviter lacks authority to issue the requested role.
   * @throws `AuthException` with `TOKEN_INVALID` when the inviter user is not found.
   */
  async invite(
    inviterUserId: string,
    email: string,
    role: string,
    tenantId: string,
    tenantName?: string
  ): Promise<void> {
    // Normalize at the service boundary to guard against callers bypassing DTO transforms.
    const normalizedEmail = normalizeEmail(email)

    const hierarchy = this.options.roles.hierarchy

    // Validate that the requested role exists in the configured hierarchy.
    if (!hasOwn(hierarchy, role)) {
      throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    }

    // Fetch the inviter to validate their role authorization.
    const inviter = await pinned(this.userRepo.findById({ id: inviterUserId, tenantId }))
    if (!inviter) {
      // The JWT references a user that no longer exists — treat as an invalid token.
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }

    // The inviter must belong to the tenant they are inviting into. Without this the only
    // authorization is the role-hierarchy check below, which says nothing about *where* the
    // role is held: an ADMIN of tenant A could mint an invitation that provisions an ADMIN
    // account inside tenant B. The shipped controller sources `tenantId` from the caller's own
    // claims, which hides it — but this is a library whose service layer consumers call
    // directly, and the authorization contract belongs here rather than in one caller.
    if (inviter.tenantId !== tenantId) {
      throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    }

    // The inviter must hold a role >= the role being invited.
    if (!hasRole(inviter.role, role, hierarchy)) {
      throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    }

    // Generate a cryptographically secure single-use token (64 hex chars).
    const rawToken = generateSecureToken(32)
    const tokenHash = sha256(rawToken)
    const ttl = this.options.invitations.tokenTtlSeconds

    const stored: StoredInvitation = {
      email: normalizedEmail,
      role,
      tenantId,
      inviterUserId,
      createdAt: new Date().toISOString()
    }

    // Re-inviting an address supersedes the previous invitation rather than adding a second
    // one. Two live tokens for one invitee is two chances for an intercepted link to be
    // redeemed, and revoking would only ever reach the newest — the older one would sit there
    // valid and unreferenced for the rest of its TTL.
    //
    // Superseding DESTROYS a pending invitation, which is the same end state `revokeInvitation`
    // produces — so it is held to the same bar. Without this, `hasRole(inviter.role, role)` was
    // the only authorisation, and it is a check about the role being REQUESTED, not the role of
    // the invitation being destroyed: any tenant member could `POST {email: bob, role: MEMBER}`
    // and delete a pending ADMIN invitation for bob, a capability the revoke route refuses them
    // and refuses even to confirm exists.
    //
    // The rank check and the write must agree about WHICH invitation is being superseded, so the
    // write is a compare-and-swap against the hash the check approved. It stores the record, points
    // the index at it and deletes the superseded record in one step: a record with no index would be
    // redeemable and out of reach of every revoke, and an index with no record gives a revoke
    // nothing to judge.
    await pinned(
      this.publishOverApproved(inviter, {
        indexKey: this.inviteeKey(normalizedEmail, tenantId),
        tokenHash,
        record: stringifyJson(stored),
        ttl
      })
    )

    const displayTenantName = tenantName ?? tenantId
    const expiresAt = new Date(Date.now() + ttl * 1_000)

    // Send the invitation email. The raw token is passed as inviteToken —
    // the IEmailProvider implementation is responsible for constructing the full URL.
    // The raw token is NOT logged here.
    // Re-thrown REDACTED, not propagated as-is: this send is awaited, so its rejection reaches
    // `AuthExceptionFilter`'s unknown-exception path, which logs it. A relay that rejects by
    // quoting the body puts `rawToken` into the error, and propagating the original would publish
    // the invitation token through this library's own filter.
    try {
      await pinned(
        this.emailProvider.sendInvitation(tenantId, normalizedEmail, {
          inviterName: inviter.name,
          tenantName: displayTenantName,
          inviteToken: rawToken,
          expiresAt
        })
      )
    } catch (err: unknown) {
      throw redactedChannelError(err)
    }
    logEvent(this.logger, 'AUTH_INVITATION_CREATED', { tenantId, actorUserId: inviterUserId })
  }

  /**
   * Whether an account's status still permits it to act.
   *
   * Routed through `assertNotBlocked` rather than an inline status test: one definition of
   * "blocked", and an inline version would have to re-implement its case-insensitive
   * comparison — a second implementation is a second thing to drift.
   *
   * @param user - The account to judge.
   * @returns `true` when the status is not one of the configured blocked ones.
   */
  private inGoodStanding(user: { status: string; deletionScheduledAt?: Date | null }): boolean {
    try {
      assertAccountUsable(user, this.options.blockedStatuses)
      return true
    } catch {
      return false
    }
  }

  /**
   * The invitee index key: the one handle the issuing side has on a pending invitation.
   *
   * The email is hashed rather than stored in the clear so a dump of the keyspace does not
   * enumerate who a tenant has been inviting, which the record itself never exposes either.
   *
   * @param email - The normalized invitee address.
   * @param tenantId - The tenant the invitation was issued for.
   * @returns The namespaced-by-caller key.
   */
  private inviteeKey(email: string, tenantId: string): string {
    return `invidx:${tenantId}:${this.inviteeIdentifier(email)}`
  }

  /**
   * Derives the invitee-index identifier for an address: `hmac('{email}')`.
   *
   * HMAC rather than a bare digest because an address is low-entropy — a plain SHA-256 of one
   * is reversible by dictionary, and this key is the one handle anyone reading a keyspace dump
   * has on who a tenant has been inviting. The tenant is not in the preimage because it is
   * already a literal segment of the key.
   *
   * The preimage is pinned by `conformance/wire-contract.json` and shared byte-for-byte with
   * rust-auth, which writes the same index into the same Redis.
   *
   * @param email - The canonicalized address.
   * @returns Hex HMAC-SHA-256 identifier.
   */
  private inviteeIdentifier(email: string): string {
    return hmacSha256(`${email}`, this.options.hmacKey)
  }

  /**
   * Refuses a caller who may not destroy the invitation their new one would supersede.
   *
   * `create`'s own authorisation is `hasRole(inviter.role, requestedRole)` — a statement about
   * the role being granted, which says nothing about the role of the record being replaced.
   * `revokeInvitation` is deliberately strict about that second question, so reaching the same
   * end state through `create` must be too, or the strictness is decoration.
   *
   * An unparseable record is superseded without a check, exactly as `revokeInvitation` treats
   * it: it can no longer be accepted either, and leaving it behind would be worse.
   *
   * @param inviter - The authenticated caller, already known to be in the tenant.
   * @param indexKey - The invitee index key.
   * @returns The hash the index held, or `null` when there was no index.
   * @throws {@link AuthException} `INSUFFICIENT_ROLE` when the caller is outranked by the
   *   pending invitation. Unlike the revoke route this cannot answer silently — the caller is
   *   asking to create something, and a silent success would report an invitation that does
   *   not exist.
   */
  private async assertMaySupersede(
    inviter: { role: string; status: string },
    indexKey: string
  ): Promise<string | null> {
    const tokenHash = await pinned(this.redis.get(indexKey))
    if (tokenHash === null) return null
    const raw = await pinned(this.redis.get(`inv:${tokenHash}`))
    const pending = raw === null ? null : this.parseInvitation(raw)
    if (pending !== null && !this.mayWithdraw(inviter, pending)) {
      logEvent(this.logger, 'AUTH_INVITATION_REFUSED', { reason: 'outranked' })
      throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    }
    return tokenHash
  }

  /**
   * Approves the supersede and stores the invitation over what was approved, retrying if the
   * address moves underneath the approval.
   *
   * The rank check and the write are separate round trips, so on their own they can disagree
   * about WHICH invitation is being superseded: an outranked caller could pass the check while
   * the index was momentarily empty and then displace a higher-ranked invitation created in
   * between. The write is therefore a compare-and-swap against the hash the check approved.
   *
   * A displaced approval is re-derived rather than refused: the contention is between two
   * legitimate writers, and one of them losing a race is not an authorisation failure. The
   * retry is bounded, because an unbounded one turns a hot address into an unbounded loop.
   *
   * A write whose reply is lost fails the invite with the invitation possibly stored and indexed:
   * its token is not emailed, and a revoke or a new invite removes it.
   *
   * @param inviter - The authenticated caller, already known to be in the tenant.
   * @param invitation - The invitee index, the new token's hash, the record and its lifetime.
   * @throws {@link AuthException} `INSUFFICIENT_ROLE` when the caller is outranked, or when the
   *   index kept moving for the whole retry budget — the caller has not been shown to be
   *   allowed to destroy whatever is there now.
   */
  private async publishOverApproved(
    inviter: { role: string; status: string },
    invitation: Omit<InvitationPublication, 'superseded'>
  ): Promise<void> {
    for (let attempt = 0; attempt < SUPERSEDE_ATTEMPTS; attempt += 1) {
      const superseded = await pinned(this.assertMaySupersede(inviter, invitation.indexKey))
      const publication = { ...invitation, superseded }
      if (await pinned(publishInvitation(this.redis, publication))) return
    }
    logEvent(this.logger, 'AUTH_INVITATION_REFUSED', { reason: 'changed_under_rank_check' })
    throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
  }

  // ---------------------------------------------------------------------------
  // revokeInvitation()
  // ---------------------------------------------------------------------------

  /**
   * Withdraws a pending invitation before it is accepted.
   *
   * An invitation is a credential: it provisions an account, at a role, inside a tenant,
   * to whoever holds the link. Until now the library could mint one and had no way to take
   * it back — a link sent to the wrong address, or sent by someone who has since left, stayed
   * redeemable for its whole TTL with nothing an operator could do about it. ASVS v5 §6.1.1
   * expects an administrative path to invalidate a credential that should no longer work.
   *
   * The revoker is held to the same bar as the issuer: they must belong to the tenant, be in
   * good standing, and out-rank the role the invitation grants. Anything looser would let a
   * member cancel an admin's invitations.
   *
   * Idempotent: revoking an invitation that never existed, already expired, or was already
   * accepted is not an error — the end state the caller asked for is the end state they get,
   * and reporting the difference would tell them whether an address has a pending invitation,
   * which is precisely what the index hashes the email to avoid disclosing.
   *
   * @param revokerUserId - Internal ID of the authenticated user withdrawing the invitation.
   * @param email - The invited address. Normalized at this boundary.
   * @param tenantId - The tenant the invitation was issued for.
   * @returns `true` when a pending invitation was removed, `false` when none was.
   * @throws {@link AuthException} `TOKEN_INVALID` when the revoker no longer exists,
   *   `INSUFFICIENT_ROLE` when they are outside the tenant or not in good standing, or
   *   `TOO_MANY_REQUESTS` when the invitation changed during each attempt to remove it.
   */
  async revokeInvitation(revokerUserId: string, email: string, tenantId: string): Promise<boolean> {
    const normalizedEmail = normalizeEmail(email)

    const revoker = await pinned(this.userRepo.findById({ id: revokerUserId, tenantId }))
    if (!revoker) {
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }
    if (revoker.tenantId !== tenantId) {
      throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    }
    // Standing is a fact about the CALLER, so refusing out loud describes nobody else — and it
    // is settled before any lookup, so a suspended account cannot use this door to ask
    // questions at all. The rank comparison below is the opposite kind of check, and is
    // answered the opposite way.
    if (!this.inGoodStanding(revoker)) {
      throw new AuthException(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    }

    const indexKey = this.inviteeKey(normalizedEmail, tenantId)
    return await pinned(this.withdrawPending(revoker, indexKey, tenantId, revokerUserId))
  }

  /**
   * Withdraws the pending invitation of a tenant addressed to `email`, for an account whose removal
   * leaves the address with no owner. No revoker is judged: the caller is the removal of the account
   * the address belongs to, which has already been authorized. Nothing is logged here, since the
   * removal logs itself.
   *
   * This method performs no authorization: it trusts its caller to have established the right to remove the
   * address's invitation, so a caller acting for a signed-in user goes through `revokeInvitation`, which
   * judges the revoker and logs.
   *
   * @param tenantId - The tenant the invitation was issued for.
   * @param email - The address, normalized at this boundary.
   * @returns `true` when a pending invitation was removed, `false` when none was.
   * @throws {@link AuthException} `TOO_MANY_REQUESTS` when the invitation changed during each attempt
   *   to remove it.
   */
  async withdrawInvitationFor(tenantId: string, email: string): Promise<boolean> {
    const indexKey = this.inviteeKey(normalizeEmail(email), tenantId)
    return await pinned(this.withdrawPending(null, indexKey, tenantId, null))
  }

  /**
   * Removes the invitation the index names, when the revoker may withdraw what is there.
   *
   * The record and the index are removed in one step, and only while both are still what was read
   * and judged here. Anything written to the address in between is read and judged again.
   *
   * @param revoker - The authenticated caller, in the tenant and in good standing; `null` for the
   *   removal of the invitee's own account, which judges no one and logs nothing.
   * @param indexKey - The invitee index key.
   * @param tenantId - The tenant, for the log.
   * @param revokerUserId - Who revokes, for the log; `null` with no revoker.
   * @returns `true` when this call removed a pending invitation, `false` when it removed none.
   * @throws {@link AuthException} `TOO_MANY_REQUESTS` when the invitation changed between the read
   *   and the removal, on every attempt.
   */
  private async withdrawPending(
    revoker: { role: string; status: string } | null,
    indexKey: string,
    tenantId: string,
    revokerUserId: string | null
  ): Promise<boolean> {
    for (let attempt = 0; attempt < REVOKE_ATTEMPTS; attempt += 1) {
      const tokenHash = await pinned(this.redis.get(indexKey))
      if (tokenHash === null) return false

      const raw = await pinned(this.redis.get(`inv:${tokenHash}`))
      if (revoker !== null && raw !== null && this.refusesRevoker(revoker, raw)) return false

      const outcome = await pinned(withdrawInvitation(this.redis, indexKey, tokenHash, raw))
      if (outcome === 'changed') continue
      if (outcome === 'absent') return false
      if (revokerUserId !== null) {
        logEvent(this.logger, 'AUTH_INVITATION_REVOKED', { tenantId, actorUserId: revokerUserId })
      }
      return true
    }
    throw new AuthException(AUTH_ERROR_CODES.TOO_MANY_REQUESTS)
  }

  /**
   * Whether the stored invitation is above the revoker, recording the refusal when it is.
   *
   * The caller names an address, not a role, so the role is read from the record. One that no longer
   * parses is withdrawn without a role check: it cannot be accepted either. The refusal is answered
   * like an address with no invitation, because a `403` would disclose that one is pending; it is
   * logged server-side.
   *
   * @param revoker - The authenticated caller.
   * @param raw - The stored record.
   * @returns `true` when the withdrawal is refused.
   */
  private refusesRevoker(revoker: { role: string; status: string }, raw: string): boolean {
    const invitation = this.parseInvitation(raw)
    if (invitation === null || this.mayWithdraw(revoker, invitation)) return false
    logEvent(this.logger, 'AUTH_INVITATION_REFUSED', { reason: 'revoke_outranked' })
    return true
  }

  /**
   * Drops the invitee index of an invitation whose record was consumed, while it still names it.
   *
   * @param invitation - The consumed record.
   * @param token - The raw token it was consumed with.
   */
  private async releaseAccepted(invitation: StoredInvitation, token: string): Promise<void> {
    const indexKey = this.inviteeKey(invitation.email, invitation.tenantId)
    await pinned(releaseIndex(this.redis, indexKey, sha256(token)))
  }

  /**
   * Parses a stored invitation, answering `null` for anything that is not one.
   *
   * @param raw - The stored JSON.
   * @returns The validated record, or `null`.
   */
  private parseInvitation(raw: string): StoredInvitation | null {
    let parsed: unknown
    try {
      parsed = parseJson(raw)
    } catch {
      // Deliberately swallowed and deliberately NOT an early return: an unparsed value stays
      // `undefined` and fails the guard below on the same line every other malformed record
      // fails on. An early return here would be a second spelling of the same answer, which no
      // test could tell apart from this one.
    }
    return isStoredInvitation(parsed) ? parsed : null
  }

  /**
   * Whether `revoker` out-ranks the role `invitation` grants.
   *
   * Standing is checked by the caller, before the invitation is looked up at all: the two
   * belong on opposite sides of the disclosure line, because this comparison depends on the
   * target and that one does not.
   *
   * @param revoker - The authenticated user, already known to be in good standing.
   * @param invitation - The pending record.
   * @returns `true` when the withdrawal is authorised.
   */
  private mayWithdraw(
    revoker: { role: string; status: string },
    invitation: StoredInvitation
  ): boolean {
    // Decided after the lookups of the revoker and of the invitation, and the deletion that follows is committed at once.
    assertRootIsStandard()
    return hasRole(revoker.role, invitation.role, this.options.roles.hierarchy)
  }

  /**
   * Re-checks, at redemption time, everything that was true of the inviter when the link was
   * minted.
   *
   * An invitation is a delegation of authority, and authority is revocable. Validating it only
   * at creation means a 48-hour token carries whatever power its author had at the moment they
   * clicked send — surviving their suspension, their demotion, and their removal from the
   * tenant. The failure is answered as `INVALID_INVITATION_TOKEN` rather than as a role error:
   * the redeemer is not the one who lost authority, and telling them *why* would describe the
   * inviter's account status to someone who may be a stranger to it.
   *
   * @param invitation - The stored record, already shape-validated.
   * @throws {@link AuthException} `INVALID_INVITATION_TOKEN` when the inviter can no longer
   *   grant what the invitation grants.
   */
  private async assertInviterStillAuthorised(invitation: StoredInvitation): Promise<void> {
    const inviter = await pinned(
      this.userRepo.findById({
        id: invitation.inviterUserId,
        tenantId: invitation.tenantId
      })
    )

    // One null test, not two. The good-standing check used to carry its own `inviter !== null`
    // and then the conjunction below repeated it — so neither could be removed without the
    // other still refusing, and no test could tell either apart from its twin.
    const stillAuthorised =
      inviter !== null &&
      this.inGoodStanding(inviter) &&
      inviter.tenantId === invitation.tenantId &&
      hasRole(inviter.role, invitation.role, this.options.roles.hierarchy)

    if (!stillAuthorised) {
      logEvent(this.logger, 'AUTH_INVITATION_REFUSED', { reason: 'inviter_cannot_grant' })
      throw new AuthException(AUTH_ERROR_CODES.INVALID_INVITATION_TOKEN)
    }
  }

  // ---------------------------------------------------------------------------
  // acceptInvitation()
  // ---------------------------------------------------------------------------

  /**
   * Accepts a pending invitation and creates the new user account.
   *
   * Steps:
   * 1. Atomically reads and deletes `inv:{sha256(dto.token)}` via `getdel()`.
   *    Missing key → `INVALID_INVITATION_TOKEN`. The atomic consumption prevents
   *    race conditions where two concurrent requests both read a valid token before
   *    either deletes it.
   * 2. Validates and parses the stored JSON — rejects malformed payloads.
   * 3. Re-validates the stored `role` against the configured hierarchy to prevent
   *    privilege escalation from a tampered Redis value.
   * 4. Verifies the invitee email is not already registered in the tenant.
   * 5. Hashes `dto.password` via `PasswordService`.
   * 6. Creates the user with `emailVerified: true` (invitation implies email ownership).
   * 7. Issues dashboard tokens.
   * 8. Calls `hooks.afterInvitationAccepted` if implemented.
   *
   * @param dto - Validated AcceptInvitationDto from the request body.
   * @param ip - Client IP address (for session audit and hooks).
   * @param userAgent - User-Agent string (for session audit and hooks).
   * @returns Full `AuthResult` with access + refresh tokens and the new user record.
   * @throws `AuthException` with `INVALID_INVITATION_TOKEN` if the token is missing or malformed.
   * @throws `AuthException` with `EMAIL_ALREADY_EXISTS` if the email is taken.
   * @throws The tenant gate's refusal when the invitation's tenant is unknown, suspended or pending
   *   deletion, or the registry cannot answer, in `enforce`; the invitation is still unspent then.
   */
  async acceptInvitation(
    dto: AcceptInvitationDto,
    ip: string,
    userAgent: string,
    headers: Record<string, string | string[] | undefined>
  ): Promise<AuthResult> {
    const tokenKey = `inv:${sha256(dto.token)}`

    await pinned(this.assertInvitedTenantUsable(tokenKey))

    // The breach screen runs BEFORE the token is spent, and the ordering is the point. The
    // consume below is a single-use `GETDEL`, so anything that fails after it destroys the
    // invitation rather than merely refusing the request — and a breached password is a
    // RECOVERABLE client error: the invitee picks another one and retries. Screening after the
    // consume told them their password was unacceptable and, in the same breath, that the only
    // credential they had to fix it was gone; the whole mail round trip had to be repeated for
    // a mistake the request itself carried. `PasswordResetService.resetPassword` was refactored
    // away from exactly this shape and records the same reasoning.
    //
    // Judging first does mean a caller holding no valid token can drive the screen, which for
    // the bundled HIBP checker is an outbound range query. That is the same exposure `register`
    // already carries on the same screen, and this route is rate-limited — the burned
    // invitation was the larger of the two costs by a wide margin.
    //
    // The duplicate-address guard below cannot move with it: it reads the invitee's address out
    // of the stored record, which only the consume produces.
    await pinned(this.passwordService.assertAcceptable(dto.password, 'password'))

    const invitation = await pinned(this.consumeInvitation(tokenKey))

    // The record is already gone; drop the index that pointed at it so a later revoke does not
    // report success over an invitation that was accepted. Both carry the same TTL, so this is
    // tidiness rather than correctness — but a stale pointer is exactly the kind of thing an
    // operator reads as "still pending".
    await pinned(this.releaseAccepted(invitation, dto.token))

    // Re-validate role against the hierarchy to guard against Redis tampering.
    if (!hasOwn(this.options.roles.hierarchy, invitation.role)) {
      throw new AuthException(AUTH_ERROR_CODES.INVALID_INVITATION_TOKEN)
    }

    // …and re-validate the INVITER, whose authority is what the invitation rests on. It was
    // checked when the link was minted and never again, so for the token's whole lifetime the
    // invitation outlived the person behind it: an admin could send one, be banned and stripped
    // of their role, and the invitee would still arrive as an admin of that tenant with a live
    // session. That is a clean way to keep a foothold across the account kill switch, which
    // makes the switch advisory. Re-reading closes it: the inviter must still exist, still be
    // in good standing, still belong to this tenant, and still out-rank the role being granted.
    await pinned(this.assertInviterStillAuthorised(invitation))

    // Guard against duplicate registrations within the same tenant.
    const { email, tenantId } = invitation
    const existing = await pinned(this.userRepo.findByEmail({ email, tenantId }))
    if (existing) {
      throw new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
    }

    // The breach screen already ran, before the token was spent — see the top of this method.
    const passwordHash = await pinned(this.passwordService.hash(dto.password))

    const authUser = await pinned(
      this.userRepo.create({
        email: invitation.email,
        name: dto.name,
        passwordHash,
        role: invitation.role,
        tenantId: invitation.tenantId,
        // Invitation implies the invitee controls the email address.
        emailVerified: true
      })
    )
    const { safeUser, result } = await pinned(this.openAccepted(authUser, ip, userAgent))
    logEvent(this.logger, 'AUTH_INVITATION_ACCEPTED', {
      userId: authUser.id,
      tenantId: authUser.tenantId
    })

    // afterInvitationAccepted is fire-and-forget: the account, the spend and the session are done.
    runDetached(
      this.logger,
      () =>
        this.hooks?.afterInvitationAccepted?.(safeUser, {
          // Invitations are a dashboard concept; the platform plane has no invite flow.
          plane: 'dashboard',
          ip,
          userAgent,
          sanitizedHeaders: sanitizeHeaders(headers)
        }),
      'afterInvitationAccepted'
    )

    return checked(result)
  }

  /**
   * Atomically reads and deletes a stored invitation and validates its shape.
   *
   * @param tokenKey - The Redis key of the invitation.
   * @returns The validated record; it is spent whatever happens next.
   * @throws {@link AuthException} with `INVALID_INVITATION_TOKEN` for a missing or malformed record.
   */
  private async consumeInvitation(tokenKey: string): Promise<StoredInvitation> {
    // Atomically read and delete — single-use enforcement prevents race conditions.
    const raw = await pinned(this.redis.getdel(tokenKey))

    if (!raw) {
      throw new AuthException(AUTH_ERROR_CODES.INVALID_INVITATION_TOKEN)
    }

    // Validate JSON structure before trusting any field values.
    let parsed: unknown
    try {
      parsed = parseJson(raw)
    } catch {
      // A record that exists but does not parse is corrupted storage, not an expired or
      // forged invitation — the caller cannot tell the two apart (both answer the same code)
      // and only this line does.
      logEvent(this.logger, 'AUTH_RECORD_INVALID', { record: 'stored_invitation' })
      // Stryker disable next-line CallExpression: equivalent — the warn above is already emitted, and with this throw gone the unparsed record fails `isStoredInvitation` on the next line and raises the identical INVALID_INVITATION_TOKEN.
      throw new AuthException(AUTH_ERROR_CODES.INVALID_INVITATION_TOKEN)
    }

    if (!isStoredInvitation(parsed)) {
      throw new AuthException(AUTH_ERROR_CODES.INVALID_INVITATION_TOKEN)
    }

    return checked(parsed)
  }

  /**
   * Records the registration and sign-in of an account the invitation just created, issues its
   * tokens and, when session management is enabled, records the session that holds them.
   *
   * The epoch read starts as soon as the account exists, and a revocation that lands before it is
   * answered is its baseline. It is awaited after `register` is stored and before `login`.
   *
   * @param authUser - The account just created.
   * @returns The account without its credential fields, and the auth result.
   * @throws `AuthException` with `INVALID_INVITATION_TOKEN` when the account was removed meanwhile.
   *   A failed epoch read surfaces its own error after `register` is stored, with no `login` and
   *   no session.
   */
  private async openAccepted(
    authUser: AuthUser,
    ip: string,
    userAgent: string
  ): Promise<{ safeUser: SafeAuthUser; result: AuthResult }> {
    const pendingEpoch = started(
      this.tokenManager.readEpoch(authUser.id, authUser.tenantId, 'dashboard')
    )
    const client = { via: 'invitation', ip, userAgent } as const
    // `register` is stored once the account exists, before the epoch is awaited, so a failed read
    // leaves the registration recorded and no sign-in. Both records precede the session, so a
    // refusal in required mode leaves none; the account stays.
    await pinned(recordRegistered(this.events, authUser, client))
    const epoch = (await pinned(pendingEpoch)).value
    await pinned(recordSignedIn(this.events, authUser, client))
    // Strip credential fields before token issuance — prevents passwordHash / mfaSecret
    // from flowing into the AuthResult.user field that is serialized in the response.
    const { passwordHash: _ph, mfaSecret: _ms, mfaRecoveryCodes: _mrc, ...safeUser } = authUser
    const result = await pinned(
      this.tokenManager.issueTokens(toAccountView(authUser), ip, userAgent, epoch, {
        ...CREDENTIAL_PROVED,
        refusedWith: AUTH_ERROR_CODES.INVALID_INVITATION_TOKEN
      })
    )
    // Omitting the session would leave the account invisible in GET /sessions and unrevokable
    // via DELETE /sessions/:id.
    if (this.options.sessions.enabled) {
      const { rawRefreshToken } = result
      const tracked = { userId: safeUser.id, tenantId: safeUser.tenantId, rawRefreshToken }
      await pinned(this.sessionService.createSession({ ...tracked, ip, userAgent }))
    }
    return checked({ safeUser, result })
  }
}
