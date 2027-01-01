/**
 * @fileoverview Withdrawing a scheduled account deletion on the account's own proof: the password,
 * and the second factor when the account has one. The account holds no session, so nothing else can
 * vouch for it.
 *
 * @layer Service
 */

import { Inject, Injectable, Logger, Optional } from '@nestjs/common'
import type { Request } from 'express'

import { BYMAX_AUTH_OPTIONS, GUARDED_USER_REPOSITORY } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { dashboardLockoutSubject } from '../constants/tenant-email-subjects'
import { hmacSha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { HookContext } from '../interfaces/auth-hooks.interface'
import type { AuthUser, IUserRepository } from '../interfaces/user-repository.interface'
import { logEvent } from '../observability/log-event'
import { tenantObserver } from '../utils/assert-tenant-usable'
import { AuthHooksRef } from '../utils/auth-hooks-ref'
import { resolveClientAddress } from '../utils/client-address'
import { heldCredential } from '../utils/held-credential'
import { LoginFailureReporter } from '../utils/login-failure'
import { normalizeEmail } from '../utils/normalize-email'
import { resolveTenantId } from '../utils/resolve-tenant-id'
import { sanitizeHeaders } from '../utils/sanitize-headers'
import { checked, pinned, PinnedAll } from '../utils/settle'
import { AccountDeletionService } from './account-deletion.service'
import { AuthEventsRecorder } from './auth-events.recorder'
import { BruteForceService } from './brute-force.service'
import { MfaService } from './mfa.service'
import { PasswordService } from './password.service'
import { TenantGateService } from './tenant-gate.service'

/** What the cancel route reads from its body. */
export interface CancelProof {
  email: string
  password: string
  mfaCode?: string | undefined
  tenantId?: string | undefined
}

/**
 * Cancels a scheduled deletion for a caller who proves they hold the account.
 *
 * It follows the order of a password sign-in: the e-mail is canonicalized, a locked address is
 * refused before any hash, an unknown address, a missing hash and a wrong password all answer
 * `auth.invalid_credentials` after the same derivation and each counts toward the same lockout.
 * Once the password matches the record is read again, so a password that a reset replaced during
 * the comparison does not pass. Only then is the account's own state described: a second factor
 * is asked for (`auth.mfa_required`), and its attempts are the sign-in challenge's. The scheduled
 * state is read after both proofs, so an account that is not scheduled answers like one that is.
 *
 * `beforeLogin` does not run on this route, so a host that vetoes sign-ins there (an IP list, a
 * CAPTCHA) must guard this route itself; `onLoginFailed` and `onLockout` do run. With no MFA service
 * registered, an account with a second factor is always answered `auth.mfa_required`.
 */
@Injectable()
@PinnedAll()
export class AccountDeletionCancelService {
  private readonly logger = new Logger(AccountDeletionCancelService.name)
  private readonly failures: LoginFailureReporter

  constructor(
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions,
    @Inject(GUARDED_USER_REPOSITORY) private readonly userRepo: IUserRepository,
    @Inject(PasswordService) private readonly passwords: PasswordService,
    @Inject(BruteForceService) private readonly bruteForce: BruteForceService,
    @Inject(AccountDeletionService) private readonly deletion: AccountDeletionService,
    @Inject(AuthHooksRef) private readonly hooksRef: AuthHooksRef,
    @Inject(AuthEventsRecorder)
    @Optional()
    private readonly events: AuthEventsRecorder | null = null,
    @Inject(MfaService) @Optional() private readonly mfa: MfaService | null = null,
    @Inject(TenantGateService)
    @Optional()
    private readonly tenantGate: TenantGateService | null = null
  ) {
    this.failures = new LoginFailureReporter(
      this.bruteForce,
      this.hooksRef,
      this.options,
      this.logger,
      this.events
    )
  }

  /**
   * Withdraws the deletion, or does nothing when the account has none scheduled.
   *
   * Every accepted password leaves `AUTH_ACCOUNT_DELETION_CANCEL_PASSWORD_ACCEPTED`, whatever the
   * second factor then answers, and a complete proof also leaves `AUTH_ACCOUNT_DELETION_CANCEL_PROVED`,
   * whether or not a deletion was scheduled. Both carry the tenant and the account and never the
   * address; the answer to the caller is the same either way, except that a recovery code is refused
   * for a blocked account with nothing scheduled, with that status's error.
   *
   * @param dto - The proof: address, password and, for an account with a second factor, its code.
   * @param req - The incoming request, for the tenant, the client address and the hook context.
   * @throws {AuthException} `auth.account_locked`, `auth.invalid_credentials`, `auth.mfa_required`,
   *   `auth.mfa_invalid_code`, `auth.mfa_not_enabled` or `auth.token_invalid` when the account's
   *   second factor changes between the two reads or the account is gone, `auth.mfa_state_conflict`
   *   when a second-factor change holds the lock, the status error (such as `auth.account_banned`)
   *   for a recovery code on a blocked account with nothing scheduled, or
   *   `auth.account_state_conflict` once the final deletion began. With `events.mode: 'required'` a refused append can answer `503` after the
   *   date is cleared; a repeat then answers `204` and records nothing, as the deletions do.
   */
  async cancel(dto: CancelProof, req: Request): Promise<void> {
    const tenantId = await pinned(
      resolveTenantId(
        dto.tenantId,
        req,
        this.options.tenantIdResolver,
        tenantObserver(this.options, this.tenantGate)
      )
    )
    const email = normalizeEmail(dto.email)
    const identifier = hmacSha256(dashboardLockoutSubject(tenantId, email), this.options.hmacKey)
    const context = this.context(req, tenantId, email)
    await pinned(this.assertNotLocked(identifier, email, tenantId, context))
    const found = await pinned(this.findKnown(dto.password, email, tenantId, identifier, context))
    if (!(await pinned(this.passwords.compare(dto.password, found.passwordHash)))) {
      await pinned(this.refuse(identifier, { email, tenantId, userId: found.id }, context))
    }
    // A correct password found at the limit is refused as a wrong one over the limit is.
    await pinned(this.failures.admit(identifier, { email, tenantId, userId: found.id }, context))
    const account = await pinned(this.userRepo.findById({ id: found.id, tenantId }))
    const user = await pinned(heldCredential(this.passwords, account, found, dto.password))
    logEvent(this.logger, 'AUTH_ACCOUNT_DELETION_CANCEL_PASSWORD_ACCEPTED', {
      tenantId,
      userId: user.id
    })
    await pinned(this.bruteForce.resetFailures(identifier))
    if (user.mfaEnabled) await pinned(this.proveSecondFactor(user, dto.mfaCode))
    logEvent(this.logger, 'AUTH_ACCOUNT_DELETION_CANCEL_PROVED', { tenantId, userId: user.id })
    await pinned(this.deletion.cancel({ id: user.id, tenantId }, { ...context, userId: user.id }))
  }

  /** Refuses a locked address before any hash is computed. */
  private async assertNotLocked(
    identifier: string,
    email: string,
    tenantId: string,
    context: HookContext
  ): Promise<void> {
    if (!(await pinned(this.bruteForce.isLockedOut(identifier)))) return
    logEvent(this.logger, 'AUTH_LOGIN_LOCKED', { plane: 'dashboard' })
    const retryAfterSeconds = await pinned(this.bruteForce.getRemainingLockoutSeconds(identifier))
    await pinned(this.failures.emit({ email, tenantId, reason: 'locked_out' }, context))
    throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_LOCKED, { retryAfterSeconds })
  }

  /** Looks the address up; an unknown one, one with no password and a foreign tenant's all fail alike. */
  private async findKnown(
    password: string,
    email: string,
    tenantId: string,
    identifier: string,
    context: HookContext
  ): Promise<AuthUser & { passwordHash: string }> {
    const user = await pinned(this.userRepo.findByEmail({ email, tenantId }))
    if (!user?.passwordHash || user.tenantId !== tenantId) {
      await pinned(this.passwords.compareDummy(password))
      return await pinned(this.refuse(identifier, { email, tenantId }, context))
    }
    return checked({ ...user, passwordHash: user.passwordHash })
  }

  /** Counts a failed proof against the sign-in lockout and refuses it. */
  private async refuse(
    identifier: string,
    who: { email: string; tenantId: string; userId?: string },
    context: HookContext
  ): Promise<never> {
    logEvent(this.logger, 'AUTH_LOGIN_INVALID_CREDENTIALS', { plane: 'dashboard' })
    await pinned(this.failures.record(identifier, who, context))
    throw new AuthException(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
  }

  /** Asks for the code, then checks it against the sign-in challenge's attempt counter. */
  private async proveSecondFactor(user: AuthUser, code: string | undefined): Promise<void> {
    // `null` reaches here past `@IsOptional()`, so anything but a non-empty string is an absent code.
    if (typeof code !== 'string' || code === '' || this.mfa === null) {
      throw new AuthException(AUTH_ERROR_CODES.MFA_REQUIRED)
    }
    await pinned(this.mfa.proveCode(user.id, user.tenantId, code))
  }

  /** The hook context of a request no session carries. */
  private context(req: Request, tenantId: string, email: string): HookContext {
    return {
      plane: 'dashboard',
      tenantId,
      email,
      ip: resolveClientAddress(req),
      userAgent: req.headers['user-agent'] ?? '',
      sanitizedHeaders: sanitizeHeaders(req.headers)
    }
  }
}
