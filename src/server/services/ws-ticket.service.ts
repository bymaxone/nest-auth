/**
 * @fileoverview Single-use WebSocket upgrade tickets.
 *
 * The browser `WebSocket` API cannot set handshake headers, so a browser client has no way to
 * present `Authorization: Bearer <token>` at the upgrade. The usual workaround — the access
 * token in the query string — writes a long-lived credential into access logs, browser history
 * and proxy caches. {@link WsJwtGuard} refuses it for exactly that reason, which left browser
 * clients with no supported path at all.
 *
 * A ticket is the other answer: opaque, single-use, ~30 seconds, and worth nothing once
 * redeemed. It is minted only from a session that is already authenticated, in good standing
 * and MFA-satisfied, so the ticket can never carry more authority than the session that asked
 * for it. Redemption asks again what can have changed since: the expiry of that token, its
 * revocation and the account's status.
 *
 * @layer Service
 */

import { Inject, Injectable, Logger, Optional } from '@nestjs/common'

import { BYMAX_AUTH_OPTIONS, GUARDED_USER_REPOSITORY } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { sessionId } from '../constants/session-id'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { DashboardJwtPayload, PlatformJwtPayload } from '../interfaces/jwt-payload.interface'
import type { IUserRepository } from '../interfaces/user-repository.interface'
import type { WsTicketPlane, WsTicketSnapshot } from '../interfaces/ws-ticket.interface'
import { WS_TICKET_TTL_SECONDS } from '../interfaces/ws-ticket.interface'
import { logEvent } from '../observability/log-event'
import { AuthRedisService } from '../redis/auth-redis.service'
import { isServiceUnavailable } from '../redis/redis-outage'
import { readStampedEpoch } from '../utils'
import { assertAccountUsable } from '../utils/assert-not-blocked'
import { assertTenantBinding, tenantBindingEnforced } from '../utils/assert-tenant-binding'
import { assertTenantUsable } from '../utils/assert-tenant-usable'
import type { HandshakeLike } from '../utils/handshake-request'
import { isRegistryUnavailable } from '../utils/is-registry-unavailable'
import { logBindingOutage } from '../utils/log-binding-outage'
import { assertPlatformMfaPolicy } from '../utils/platform-mfa-policy'
import { checked, pinned, PinnedAll } from '../utils/settle'
import { wsTicketPlane } from '../utils/ws-ticket-snapshot'
import { AccountStatusService } from './account-status.service'
import { AuthRevocationService } from './auth-revocation.service'
import { TenantGateService } from './tenant-gate.service'

/**
 * Seconds a ticket is kept short of the access token's expiry, to cover the time between reading
 * the clock and Redis applying the write.
 */
const EXPIRY_MARGIN_SECONDS = 1

@PinnedAll()
@Injectable()
export class WsTicketService {
  private readonly logger = new Logger(WsTicketService.name)
  private warnedUnbound = false

  constructor(
    @Inject(AuthRedisService) private readonly redis: AuthRedisService,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions,
    @Inject(GUARDED_USER_REPOSITORY) private readonly userRepo: IUserRepository,
    @Inject(AuthRevocationService) private readonly revocation: AuthRevocationService,
    @Inject(AccountStatusService) private readonly accountStatus: AccountStatusService,
    // Asked about the tenant the ticket was minted for, on every redeem.
    @Inject(TenantGateService)
    @Optional()
    private readonly tenantGate: TenantGateService | null = null
  ) {}

  /**
   * Mints a ticket from an already-verified access-token payload.
   *
   * The caller is responsible for having run the authentication, status and MFA guards — the
   * payload reaching here is what those guards admitted. Nothing from the token itself is
   * copied into the ticket beyond the identity it proved, the two keys its revocation is read
   * by (`jti`, `epoch`) and its expiry: no signature, nothing that could be replayed against the
   * REST surface.
   *
   * A ticket expires no later than the access token that minted it. A logout blacklists the
   * token's `jti` only for the token's remaining life, so a ticket given longer than that would
   * outlive the entry that refuses it and redeem after its session ended. The lifetime is
   * therefore the smaller of {@link WS_TICKET_TTL_SECONDS} and the token's remaining seconds less
   * a one-second margin, and a token with none left mints nothing.
   *
   * @param payload - The verified dashboard access-token payload.
   * @returns The raw ticket and how long it is valid for, in seconds.
   * @throws {@link AuthException} `auth.token_invalid` when the token has no life left.
   */
  async issue(payload: DashboardJwtPayload): Promise<{ ticket: string; expiresIn: number }> {
    this.assertSecondFactor(payload)

    // Refused before any account read: a token with no life left mints nothing, and the lifetime
    // is measured again below, after the awaits, because that is the one that reaches Redis.
    this.lifetimeFor(payload)

    // The snapshot is read from the ACCOUNT, not from the token.
    //
    // A ticket authorizes a socket for that socket's whole lifetime — there is no per-request
    // gate behind it — so the snapshot is the last chance to describe the account correctly.
    // Copying `payload.status` did not: rotation stamps that claim empty by construction, so
    // every ticket minted from a rotated token carried no status at all, and the socket ran
    // with a blank authorization field for as long as it stayed open. Re-reading also closes
    // the window the `us:` cache leaves open on the route in front of this one, and gives the
    // socket the role and tenant the account holds now rather than the ones its login did.
    const user = await pinned(
      this.userRepo.findById({ id: payload.sub, tenantId: payload.tenantId })
    )
    if (!user) throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    assertAccountUsable(user, this.options.blockedStatuses)

    const sid = sessionId(payload.sid)
    const snapshot: WsTicketSnapshot = {
      plane: 'dashboard',
      sub: user.id,
      tenantId: user.tenantId,
      role: user.role,
      status: user.status,
      mfaEnabled: payload.mfaEnabled,
      mfaVerified: payload.mfaVerified,
      jti: payload.jti,
      epoch: readStampedEpoch(payload),
      exp: Math.floor(payload.exp),
      ...(sid === undefined ? {} : { sid })
    }

    // Measured last, after every await above: Redis applies the TTL from the moment it receives
    // the write, so a lifetime read before the account lookup would carry the ticket past the
    // token's expiry by the length of that lookup.
    const lifetime = this.lifetimeFor(payload)
    const ticket = await pinned(this.redis.mintWsTicket(snapshot, lifetime))
    logEvent(this.logger, 'AUTH_WS_TICKET_ISSUED', {
      userId: payload.sub,
      tenantId: payload.tenantId
    })
    return checked({ ticket, expiresIn: lifetime })
  }

  /**
   * Mints a single-use ticket for a platform administrator's WebSocket upgrade.
   *
   * The platform twin of {@link issue}: the same second-factor rule, the same lifetime, the same
   * keyspace, and a snapshot that names the plane it was minted for and no tenant. The role and status
   * written into the snapshot are the administrator's own, read from the platform account now, as
   * {@link issue} does for a dashboard user: the snapshot authorizes the socket for its whole life, and
   * a platform access token carries a role that may have changed since and no status at all.
   *
   * @param payload - The verified platform access-token payload.
   * @returns The raw ticket and its lifetime in seconds.
   * @throws {@link AuthException} `auth.mfa_required` for an enrolled session that has not cleared its
   *   challenge, `auth.token_invalid` for a token with no life left or an administrator that is gone,
   *   and the `auth.*` code of the status when the account is blocked. Under `platform.mfa:
   *   'required'`, `auth.mfa_enrollment_required` for an administrator who has not enrolled,
   *   after the status check.
   */
  async issuePlatform(payload: PlatformJwtPayload): Promise<{ ticket: string; expiresIn: number }> {
    this.assertSecondFactor(payload)
    this.lifetimeFor(payload)
    const { role, status } = await pinned(
      this.accountStatus.assertPlatformAccountUsable(payload.sub)
    )
    this.assertEnrolled(payload.mfaEnabled)
    const sid = sessionId(payload.sid)
    const snapshot: WsTicketSnapshot = {
      plane: 'platform',
      sub: payload.sub,
      role,
      status,
      mfaEnabled: payload.mfaEnabled,
      mfaVerified: payload.mfaVerified,
      jti: payload.jti,
      epoch: readStampedEpoch(payload),
      exp: Math.floor(payload.exp),
      ...(sid === undefined ? {} : { sid })
    }
    const lifetime = this.lifetimeFor(payload)
    const ticket = await pinned(this.redis.mintWsTicket(snapshot, lifetime))
    logEvent(this.logger, 'AUTH_WS_TICKET_ISSUED', { userId: payload.sub })
    return checked({ ticket, expiresIn: lifetime })
  }

  /**
   * Refuses a token whose session has not satisfied the second factor it is enrolled in.
   *
   * Applied here rather than through `MfaRequiredGuard`: that guard is only registered when MFA is
   * configured, and this endpoint has to work on deployments without it. The rule itself is the
   * guard's, unchanged.
   *
   * @param payload - The verified access-token payload.
   * @throws {@link AuthException} `auth.token_invalid` for a malformed `mfaEnabled`, and
   *   `auth.mfa_required` for an enrolled session that has not cleared its challenge.
   */
  private assertSecondFactor(payload: { mfaEnabled: boolean; mfaVerified: boolean }): void {
    // A malformed `mfaEnabled` is an invalid token, and an enrolled session that has not cleared
    // its challenge cannot mint a ticket that would outlive the challenge it skipped.
    if (typeof payload.mfaEnabled !== 'boolean') {
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }
    if (payload.mfaEnabled && payload.mfaVerified !== true) {
      logEvent(this.logger, 'AUTH_WS_TICKET_REFUSED', { reason: 'mfa_not_satisfied' })
      throw new AuthException(AUTH_ERROR_CODES.MFA_REQUIRED)
    }
  }

  /**
   * Refuses an administrator who has not enrolled while `platform.mfa` is `'required'`.
   *
   * A ticket opens a socket, which is never an enrolment route, so no exemption applies. It runs
   * after the account's status check, so a blocked administrator gets the status code.
   *
   * @param mfaEnabled - Whether the administrator has MFA enabled, from the token or the snapshot.
   * @throws {@link AuthException} `auth.mfa_enrollment_required`.
   */
  private assertEnrolled(mfaEnabled: boolean): void {
    try {
      assertPlatformMfaPolicy(this.options.platform.mfa, mfaEnabled, false)
    } catch (error) {
      logEvent(this.logger, 'AUTH_WS_TICKET_REFUSED', { reason: 'mfa_enrollment_required' })
      throw error
    }
  }

  /**
   * The seconds a ticket minted now may live: the smaller of {@link WS_TICKET_TTL_SECONDS} and what
   * the access token has left.
   *
   * Kept short of the token's expiry on purpose. `ceil` on the clock leaves between 0 and 1 second
   * of slack, and one further second is held back, so the ticket still ends no later than the
   * token when the write reaches Redis up to a second after this reading, at every sub-second
   * offset. An absent or non-numeric `exp` is NaN here and fails the comparison, which refuses
   * rather than mints.
   *
   * @param payload - The verified access-token payload the ticket is minted from.
   * @returns A positive whole number of seconds.
   * @throws {@link AuthException} `auth.token_invalid` when the token has no life left.
   */
  private lifetimeFor(payload: { exp: number }): number {
    const lifetime = Math.min(
      WS_TICKET_TTL_SECONDS,
      payload.exp - Math.ceil(Date.now() / 1000) - EXPIRY_MARGIN_SECONDS
    )
    if (!(lifetime > 0)) {
      logEvent(this.logger, 'AUTH_WS_TICKET_REFUSED', { reason: 'no_life_left' })
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }
    return lifetime
  }

  /**
   * Redeems a ticket at the handshake, consuming it, and refuses one that no longer holds.
   *
   * A socket is authenticated once and not revalidated by this library, so the minting token's
   * expiry and revocation and the account's status are all asked here. The status is read from
   * the repository for a dashboard snapshot, not from the status cache, and from the platform
   * account for a platform one.
   *
   * The call names the plane it serves, `dashboard` unless `options.plane` says otherwise, and a ticket
   * of the other plane is refused before any session or account is read, so a host that never heard of
   * platform tickets cannot be handed one by the shared `wst:` keyspace.
   *
   * A refusal consumes the ticket like a success does.
   *
   * @param ticket - The raw ticket from the upgrade request.
   * @param expectedTenantId - The tenant this connection belongs to. A host that calls this
   *   itself must pass it, or `options.request` under `enforceTenantBinding`: without either a
   *   ticket of any tenant is accepted.
   * @param options - `plane` is the plane this connection serves, `'dashboard'` when omitted: a
   *   ticket minted for the other plane, and any value that is not a plane, is refused. A platform
   *   gateway passes `{ plane: 'platform' }`. `requireTenant` refuses a snapshot that names no tenant
   *   before anything is read for it, and with `plane: 'platform'` it refuses every ticket.
   *   `request` is the upgrade request: under `enforceTenantBinding` a snapshot with a tenant is
   *   refused unless the configured `tenantIdResolver` resolves the request to that tenant, with
   *   `X-Forwarded-Host` believed only from a peer `isTrustedProxy` approves.
   *   {@link WsJwtGuard} passes both, because the socket it admits is a dashboard one.
   * @returns The identity the socket is authorized as.
   * @throws {@link AuthException} `auth.token_invalid` when the ticket is unknown, already
   *   redeemed or expired, was minted by a session since revoked, names another tenant than the
   *   expected one or the request's, or none where one is required, is of another plane than the one
   *   asked for, or its account is gone — deliberately
   *   indistinguishable to the caller — and the `auth.*` code of the status when the account is
   *   blocked. Under `enforceTenantBinding` also `auth.tenant_registry_unavailable` or
   *   `auth.service_unavailable` (503) when the resolver cannot answer. With or without the binding,
   *   for a snapshot that names a tenant, the tenant gate adds `auth.tenant_not_found` (404) and
   *   `auth.tenant_suspended` (403) for a tenant it refuses, `auth.tenant_registry_unavailable` or
   *   `auth.service_unavailable` (503) when it cannot answer, and `auth.feature_not_configured`
   *   when it is in `enforce` and none is wired. The ticket is spent before any of these checks, so
   *   the same ticket answers `auth.token_invalid` afterwards and the client needs a new one.
   */
  async redeem(
    ticket: string,
    expectedTenantId?: string,
    options?: { plane?: WsTicketPlane; requireTenant?: boolean; request?: HandshakeLike }
  ): Promise<WsTicketSnapshot> {
    const snapshot = ticket ? await pinned(this.redis.redeemWsTicket(ticket)) : null
    if (!snapshot) {
      // Worth a line: a ticket that will not redeem is either a replay of a captured upgrade
      // URL or a client that took longer than the window to open its socket, and an operator
      // seeing a run of these is looking at one or the other.
      logEvent(this.logger, 'AUTH_WS_TICKET_REFUSED', { reason: 'unknown_or_used' })
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }
    // The record's own lifetime ends before the token does; this holds where another writer of
    // the keyspace, or its clock, did not keep that.
    if (snapshot.exp !== undefined && snapshot.exp * 1000 <= Date.now()) {
      logEvent(this.logger, 'AUTH_WS_TICKET_REFUSED', { reason: 'expired' })
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }
    if (expectedTenantId !== undefined && snapshot.tenantId !== expectedTenantId) {
      logEvent(this.logger, 'AUTH_WS_TICKET_REFUSED', { reason: 'tenant_mismatch' })
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }
    // The plane the record was minted for decides every read below. A record that cannot say, or that
    // contradicts itself, has no plane and so matches no request.
    const plane = wsTicketPlane(snapshot)
    // Fail closed: a caller that names no plane serves the dashboard, so a platform ticket redeems only
    // where the host asked for it, and a contradictory request (a tenant required of a platform socket)
    // or a record with no plane matches nothing.
    const wanted = options?.plane ?? 'dashboard'
    if (wanted !== plane || (options?.requireTenant === true && plane !== 'dashboard')) {
      logEvent(this.logger, 'AUTH_WS_TICKET_REFUSED', { reason: 'plane' })
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }
    // Before the session and account reads: a connection on another tenant's host is refused
    // without a store round trip, and a tenant the gate refuses is refused before them too, whether
    // or not the binding applies; the gate reads Redis and, on a miss, the registry. A snapshot with
    // no tenant has nothing to bind and nothing to ask the gate.
    if (snapshot.tenantId !== undefined) {
      await pinned(
        this.assertBound(snapshot.tenantId, options?.request, expectedTenantId !== undefined)
      )
      await pinned(assertTenantUsable(this.options, this.tenantGate, snapshot.tenantId))
    }
    await pinned(this.assertSessionStands(snapshot, plane))
    await pinned(this.assertAccountUsable(snapshot))
    return checked(snapshot)
  }

  /**
   * Holds the snapshot's tenant to the tenant the upgrade request resolves to, under
   * `enforceTenantBinding`.
   *
   * Without `request` there is nothing to resolve, so the binding is not applied. A host that
   * enabled it is told so once per instance, as `verifyAccessToken` does, rather than refused:
   * a call without the request is admitted unbound. A caller that passed `expectedTenantId` is
   * bound by it, and is not told.
   *
   * @param tenantId - The snapshot's tenant.
   * @param request - The upgrade request, when the caller passed it.
   * @param expectedTenant - Whether the caller passed `expectedTenantId`, which `redeem` has
   *   already held the snapshot to.
   * @throws {@link AuthException} `auth.token_invalid` when the request resolves to another
   *   tenant or to none; `auth.tenant_registry_unavailable` or `auth.service_unavailable` (503)
   *   when the resolver cannot answer, with the ticket already spent.
   */
  private async assertBound(
    tenantId: string,
    request: HandshakeLike | undefined,
    expectedTenant: boolean
  ): Promise<void> {
    if (request !== undefined) {
      try {
        await pinned(assertTenantBinding(this.options, request, tenantId))
      } catch (error) {
        // An outage is a store event, not a refusal of the binding. The ticket is already spent by
        // then, so the caller needs a new one before it tries again.
        if (isRegistryUnavailable(error) || isServiceUnavailable(error))
          logBindingOutage(
            this.logger,
            'tenant_binding_lookup',
            this.options.tenantIdResolver,
            error
          )
        else logEvent(this.logger, 'AUTH_WS_TICKET_REFUSED', { reason: 'tenant_binding' })
        throw error
      }
      return
    }
    if (!expectedTenant && tenantBindingEnforced(this.options) && !this.warnedUnbound) {
      this.warnedUnbound = true
      this.logger.warn(
        'redeem: enforceTenantBinding is on but no request was passed, so the tenant binding ' +
          'is not applied to this call. Pass the handshake as `request`.'
      )
    }
  }

  /**
   * Refuses a snapshot whose minting session has been revoked, through the same channels a
   * bearer token is held to. The platform plane is named for a snapshot with no tenant, the way
   * the epoch key itself is.
   *
   * @param snapshot - The redeemed snapshot.
   * @throws {@link AuthException} `auth.token_invalid`.
   */
  private async assertSessionStands(
    snapshot: WsTicketSnapshot,
    plane: WsTicketPlane
  ): Promise<void> {
    const revoked = await pinned(
      this.revocation.isAccessTokenRevoked(
        {
          jti: snapshot.jti,
          sub: snapshot.sub,
          epoch: snapshot.epoch,
          tenantId: snapshot.tenantId,
          sid: snapshot.sid
        },
        plane
      )
    )
    if (revoked) {
      logEvent(this.logger, 'AUTH_WS_TICKET_REFUSED', { reason: 'session_revoked' })
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }
  }

  /**
   * Refuses a snapshot whose account is gone or blocked now.
   *
   * @param snapshot - The redeemed snapshot.
   * @throws {@link AuthException} as {@link redeem} documents.
   */
  private async assertAccountUsable(snapshot: WsTicketSnapshot): Promise<void> {
    const { sub, tenantId } = snapshot
    if (tenantId === undefined) {
      await pinned(this.accountStatus.assertPlatformAccountUsable(sub))
      this.assertEnrolled(snapshot.mfaEnabled)
      return
    }
    const user = await pinned(this.userRepo.findById({ id: sub, tenantId }))
    if (!user) {
      logEvent(this.logger, 'AUTH_WS_TICKET_REFUSED', { reason: 'account_gone' })
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }
    try {
      assertAccountUsable(user, this.options.blockedStatuses)
    } catch (error) {
      logEvent(this.logger, 'AUTH_WS_TICKET_REFUSED', { reason: 'account_blocked' })
      throw error
    }
  }
}
