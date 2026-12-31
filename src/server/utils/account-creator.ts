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
  IAccountProvisioner,
  ProvisionAccountInput,
  ProvisionedAccount
} from '../interfaces/account-provisioner.interface'
import type { HookContext } from '../interfaces/auth-hooks.interface'
import type {
  AuthUser,
  IUserRepository,
  SafeAuthUser
} from '../interfaces/user-repository.interface'
import { logEvent } from '../observability/log-event'
import type { AuthEventsRecorder } from '../services/auth-events.recorder'
import type { PasswordService } from '../services/password.service'
import type { HooksSource } from './auth-hooks-ref'
import { toSafeUser } from './mfa-safe-user'
import { normalizeEmail } from './normalize-email'
import { runDetached } from './run-detached'
import { createEmptyHookContext } from './sanitize-headers'
import { checked, pinned } from './settle'

/** What {@link AccountCreator} reads from the service that owns it. */
export interface AccountCreatorDeps {
  readonly options: ResolvedOptions
  readonly userRepo: IUserRepository
  readonly hooks: HooksSource
  readonly passwordService: PasswordService
  readonly logger: Logger
  /** Where `register` is recorded; absent for an owner that records nothing. */
  readonly events?: AuthEventsRecorder | null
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
    const { account, refusal } = await pinned(this.provisionKeepingRefusal(input))
    if (refusal !== undefined) throw refusal
    return checked(account)
  }

  /**
   * {@link AccountCreator.provision} with the event store's refusal handed back beside the account
   * instead of raised, for a caller that has to tell it apart from a failure to create the account.
   *
   * @internal
   * @throws {@link AuthException} as `provision` does for everything but the append.
   */
  async provisionKeepingRefusal(input: ProvisionAccountInput): Promise<KeptRefusal> {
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
    const refusal = await pinned(this.announce(user, input.tenantId, context, 'admin'))
    const account = emailVerification === undefined ? { user } : { user, emailVerification }
    return checked({ account, refusal })
  }

  /**
   * Logs the registration, runs `afterRegister` detached, then records it. A hook failure never
   * reaches the caller. A refused append, which only `events.mode: 'required'` produces, is returned
   * and not thrown, after the hook was told: whatever this returns is the refusal of the append, and
   * whatever it throws is something else.
   *
   * @returns The refusal, or `undefined` when the registration was recorded or nothing records it.
   */
  async announce(
    safeUser: SafeAuthUser,
    tenantId: string,
    context: HookContext,
    via: 'password' | 'admin' = 'password'
  ): Promise<unknown> {
    const { logger, events } = this.deps
    const hooks = this.deps.hooks.get()
    logEvent(logger, 'AUTH_USER_REGISTERED', { userId: safeUser.id, tenantId, via })

    // afterRegister — fire-and-forget; errors must not propagate.
    if (hooks?.afterRegister) {
      const afterRegister = hooks.afterRegister.bind(hooks)
      runDetached(logger, () => afterRegister(safeUser, context), 'afterRegister')
    }
    if (!events) return undefined
    try {
      await pinned(
        events.settle({
          type: 'register',
          plane: 'dashboard',
          tenantId,
          userId: safeUser.id,
          email: safeUser.email,
          ip: context.ip,
          userAgent: context.userAgent,
          via
        })
      )
      return undefined
    } catch (refusal: unknown) {
      return refusal
    }
  }

  /** {@link AccountCreator.announce}, raising the refusal. */
  async announceRegistration(
    safeUser: SafeAuthUser,
    tenantId: string,
    context: HookContext
  ): Promise<void> {
    const refusal = await pinned(this.announce(safeUser, tenantId, context))
    if (refusal !== undefined) throw refusal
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
    const hooks = this.deps.hooks.get()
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

/** An account that was created, and the event store's refusal to record it when there was one. */
export interface KeptRefusal {
  readonly account: ProvisionedAccount
  readonly refusal?: unknown
}

/** What the provisioner needs of a creator. */
type Provisioning = Pick<AccountCreator, 'provision' | 'provisionKeepingRefusal'>

const CREATORS = new WeakMap<object, Provisioning>()

/**
 * Records which creator an owner builds accounts with, so the provisioner can reach it without the
 * owner carrying a public method that opens an account outside a request.
 *
 * The creator is not a plain provider because it sends the first code through the owner's private
 * `sendFirstCode`, which resend shares; only the owner can hand that closure over.
 */
export function bindAccountCreator(owner: object, creator: Provisioning): void {
  CREATORS.set(owner, creator)
}

/**
 * The provisioner for an owner that bound a creator: what the `admin` subpath receives under
 * `BYMAX_AUTH_ACCOUNT_PROVISIONER`.
 *
 * @throws Error when nothing was bound to `owner`.
 */
export function provisionerOf(owner: object): IAccountProvisioner {
  const creator = CREATORS.get(owner)
  if (creator === undefined) throw new Error('No account creator is bound to this owner')
  // The second member is read by the `admin` subpath through a type guard; the declared type stays the
  // public one, so it adds nothing to the published surface.
  const provisioner = {
    provisionAccount: (input: ProvisionAccountInput): Promise<ProvisionedAccount> =>
      creator.provision(input),
    provisionKeepingRefusal: (input: ProvisionAccountInput): Promise<KeptRefusal> =>
      creator.provisionKeepingRefusal(input)
  }
  return provisioner
}
