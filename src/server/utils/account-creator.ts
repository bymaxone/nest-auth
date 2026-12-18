/**
 * @fileoverview How an account comes into being: the rules a registration and an administrator's
 * provisioning share, so neither can drift from the other.
 *
 * @layer Utility
 */

import type { Logger } from '@nestjs/common'

import type { CodeDelivery } from '../../shared/types/code-delivery.types'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type {
  ProvisionAccountInput,
  ProvisionedAccount
} from '../interfaces/account-provisioner.interface'
import type { HookContext, IAuthHooks } from '../interfaces/auth-hooks.interface'
import type {
  AuthUser,
  IUserRepository,
  SafeAuthUser
} from '../interfaces/user-repository.interface'
import { logEvent } from '../observability/log-event'
import type { PasswordService } from '../services/password.service'
import { toSafeUser } from './mfa-safe-user'
import { normalizeEmail } from './normalize-email'
import { runDetached } from './run-detached'
import { createEmptyHookContext } from './sanitize-headers'
import { checked, pinned } from './settle'

/** What {@link AccountCreator} reads from the service that owns it. */
export interface AccountCreatorDeps {
  readonly options: ResolvedOptions
  readonly userRepo: IUserRepository
  readonly hooks: IAuthHooks | null
  readonly passwordService: PasswordService
  readonly logger: Logger
}

/** Sends the first verification code of a new account; nothing when none is required. */
export type SendFirstCode = (
  tenantId: string,
  email: string,
  userId: string
) => Promise<CodeDelivery | undefined>

/**
 * The part of a registration every way of creating an account shares: the `beforeRegister` hook,
 * uniqueness, the password policy and hash, the row, and the first verification code.
 */
export class AccountCreator {
  constructor(
    private readonly deps: AccountCreatorDeps,
    private readonly sendFirstCode: SendFirstCode
  ) {}

  /**
   * Creates an account with no request, session or token, for the `admin` subpath.
   *
   * It does not refuse an `invitation-only` deployment, and a role it names is held to
   * `roles.hierarchy`.
   *
   * @throws {@link AuthException} `VALIDATION` for an unknown role, `EMAIL_ALREADY_EXISTS` for a
   *   taken address, `FORBIDDEN` when `beforeRegister` refuses.
   */
  async provision(input: ProvisionAccountInput): Promise<ProvisionedAccount> {
    if (input.role !== undefined && !Object.hasOwn(this.deps.options.roles.hierarchy, input.role)) {
      throw new AuthException(AUTH_ERROR_CODES.VALIDATION)
    }
    const email = normalizeEmail(input.email)
    const context: HookContext = {
      ...createEmptyHookContext(),
      plane: 'dashboard',
      tenantId: input.tenantId
    }
    const { newUser, emailVerification } = await pinned(
      this.create(
        {
          email,
          name: input.name,
          tenantId: input.tenantId,
          password: input.password ?? null,
          explicit: {
            ...(input.role !== undefined && { role: input.role }),
            ...(input.emailVerified !== undefined && { emailVerified: input.emailVerified })
          }
        },
        context
      )
    )
    const user = toSafeUser(newUser)
    this.announce(user, input.tenantId, context)
    return checked(emailVerification === undefined ? { user } : { user, emailVerification })
  }

  /** Logs the registration and runs `afterRegister` detached: its failure never reaches the caller. */
  announce(safeUser: SafeAuthUser, tenantId: string, context: HookContext): void {
    const { hooks, logger } = this.deps
    logEvent(logger, 'AUTH_USER_REGISTERED', { userId: safeUser.id, tenantId, via: 'password' })

    // afterRegister — fire-and-forget; errors must not propagate.
    if (hooks?.afterRegister) {
      const afterRegister = hooks.afterRegister.bind(hooks)
      runDetached(logger, () => afterRegister(safeUser, context), 'afterRegister')
    }
  }

  /**
   * Runs the hook, checks the address, hashes the password and stores the row.
   *
   * `explicit` holds what the caller of this service chose; it wins over the hook's
   * `modifiedData`. A registration passes none, so a `role` or `status` in its body stays inert.
   */
  async create(
    input: {
      email: string
      name: string
      tenantId: string
      password: string | null
      explicit: { role?: string; emailVerified?: boolean }
    },
    context: HookContext
  ): Promise<{ newUser: AuthUser; emailVerification: CodeDelivery | undefined }> {
    const { email, name, tenantId, password, explicit } = input
    const { options, userRepo, passwordService } = this.deps

    const hookOverrides = await pinned(this.runBeforeRegister({ email, name, tenantId }, context))
    await pinned(this.assertAddressFree(email, tenantId, password))

    let passwordHash: string | null = null
    if (typeof password === 'string') {
      await pinned(passwordService.assertAcceptable(password, 'password'))
      passwordHash = await pinned(passwordService.hash(password))
    }

    const role = explicit.role ?? hookOverrides.role
    const emailVerified = options.emailVerification.required
      ? explicit.emailVerified === true
      : (explicit.emailVerified ?? hookOverrides.emailVerified)

    const newUser = await pinned(
      userRepo.create({
        email,
        name,
        passwordHash,
        tenantId,
        ...(typeof role === 'string' && { role }),
        ...(typeof hookOverrides.status === 'string' && { status: hookOverrides.status }),
        ...(typeof emailVerified === 'boolean' && { emailVerified })
      })
    )

    // A verified address has no code to wait for.
    const emailVerification =
      emailVerified === true
        ? undefined
        : await pinned(this.sendFirstCode(tenantId, email, newUser.id))

    return checked({ newUser, emailVerification })
  }

  /**
   * Runs the `beforeRegister` hook, the only hook that can block the flow, and returns the privileged
   * fields it chose. They are held apart from the caller's input so a `role` the hook chose is never
   * confused with one the caller sent.
   */
  private async runBeforeRegister(
    data: { email: string; name: string; tenantId: string },
    context: HookContext
  ): Promise<{ role?: string; status?: string; emailVerified?: boolean }> {
    const { hooks } = this.deps
    if (!hooks?.beforeRegister) return checked({})
    const hookResult = await pinned(hooks.beforeRegister(data, context))
    if (!hookResult.allowed) {
      throw new AuthException(AUTH_ERROR_CODES.FORBIDDEN)
    }
    return checked(hookResult.modifiedData ?? {})
  }

  /**
   * Refuses an address that is taken, before anything is hashed.
   *
   * The conflict path still pays the KDF. Skipping it is the cheaper thing to do and it leaks: a taken
   * address answers in single-digit milliseconds while a free one spends ~100 ms deriving, which
   * enumerates accounts by clock even for a caller who ignores the status code. The response itself
   * cannot be made uniform here — registration issues tokens, and there are none to issue for an
   * account the caller does not own — so the timing is the part that can be fixed, and it is. What
   * bounds the disclosure that remains is the route's own limit (10/hour), keyed to an address the
   * caller cannot choose.
   *
   * The dummy derivation is the same one the login path spends on an unknown address, so this adds no
   * amplification a login could not already be used for. An account created with no password has no
   * derivation to match, and its caller is the host's own code.
   */
  private async assertAddressFree(
    email: string,
    tenantId: string,
    password: string | null
  ): Promise<void> {
    const existing = await pinned(this.deps.userRepo.findByEmail({ email, tenantId }))
    if (!existing) return
    if (typeof password === 'string') {
      await pinned(this.deps.passwordService.compareDummy(password))
    }
    throw new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
  }
}
