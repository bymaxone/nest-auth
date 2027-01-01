/**
 * @fileoverview The administrative actions on accounts, each audited through the runner.
 *
 * @layer Admin
 */

import { Inject, Injectable } from '@nestjs/common'
import { isEmail } from 'class-validator'

import {
  AUTH_ERROR_CODES,
  AuthException,
  BYMAX_AUTH_ACCOUNT_PROVISIONER,
  BYMAX_AUTH_OPTIONS
} from '@bymax-one/nest-auth'
import type {
  IAccountProvisioner,
  ProvisionAccountInput,
  ProvisionedAccount,
  ResolvedOptions
} from '@bymax-one/nest-auth'

import { assertActor, assertRoleWithinReach } from './admin-actor'
import type { AdminActorInput } from './admin-actor'
import { AdminAuditRunner } from './admin-audit-runner'
import { namedParameter } from './named-parameter'

/** What `createUser` takes. */
export interface CreateUserInput {
  /** The account's address. Trimmed and lowercased before it is stored. */
  email: string
  /** The display name, 2 to 128 characters with no control character. */
  name: string
  /**
   * The initial password, held to the same policy as a registration. Absent: the account has no
   * password and cannot sign in with one until it has one set.
   */
  password?: string
  /** The initial role: a key of `roles.hierarchy`. Absent: the repository's default. */
  role?: string
  /** `true` marks the address verified and sends no code. Defaults to `false`. */
  emailVerified?: boolean
}

/** Longest address, name and password the registration accepts. */
const MAX_EMAIL = 255
const MAX_NAME = 128
const MAX_PASSWORD = 128
const MIN_NAME = 2

/** A control character, which no name or tenant may carry. */
const CONTROL = new RegExp('[\\p{Cc}]', 'u')

/** An unpaired surrogate, which would hash like U+FFFD. */
const UNPAIRED = new RegExp('\\p{Cs}', 'u')

/** What the library's own provisioner returns beside the account: the event store's refusal, when there was one. */
interface KeptRefusal {
  readonly account: ProvisionedAccount
  readonly refusal?: unknown
}

/** A provisioner that hands the event store's refusal back instead of raising it. */
interface RefusalKeeping extends IAccountProvisioner {
  provisionKeepingRefusal(input: ProvisionAccountInput): Promise<KeptRefusal>
}

/** Whether the provisioner is the library's own, which can keep the refusal apart; a host's may not be. */
function keepsRefusal(provisioner: IAccountProvisioner): provisioner is RefusalKeeping {
  return (
    'provisionKeepingRefusal' in provisioner &&
    typeof provisioner.provisionKeepingRefusal === 'function'
  )
}

/** Creates the account, keeping the event store's refusal apart when the provisioner can. */
async function provisioned(
  accounts: IAccountProvisioner,
  input: ProvisionAccountInput
): Promise<KeptRefusal> {
  if (keepsRefusal(accounts)) return accounts.provisionKeepingRefusal(input)
  return { account: await accounts.provisionAccount(input) }
}

/** The refusal for an input that is not shaped right. */
function malformed(): AuthException {
  return new AuthException(AUTH_ERROR_CODES.VALIDATION)
}

/** Whether `value` is a well-formed string of `min` to `max` characters, counted as the DTOs count them. */
function textOf(value: unknown, min: number, max: number): value is string {
  if (typeof value !== 'string' || UNPAIRED.test(value)) return false
  const length = Array.from(value).length
  return length >= min && length <= max
}

/** The fields of `input` as the registration would have accepted them, or a refusal. */
function assertInput(input: unknown): CreateUserInput {
  if (typeof input !== 'object' || input === null) throw malformed()
  const field = (key: string): unknown => namedParameter(input, key)
  const email = field('email')
  const name = field('name')
  const password = field('password')
  const role = field('role')
  const emailVerified = field('emailVerified')
  if (typeof email !== 'string' || !textOf(email.trim(), 1, MAX_EMAIL) || !isEmail(email.trim())) {
    throw malformed()
  }
  if (!textOf(name, MIN_NAME, MAX_NAME) || CONTROL.test(name)) throw malformed()
  if (password !== undefined && !textOf(password, 1, MAX_PASSWORD)) throw malformed()
  if (role !== undefined && !textOf(role, 1, MAX_NAME)) throw malformed()
  if (emailVerified !== undefined && typeof emailVerified !== 'boolean') throw malformed()
  return {
    email,
    name,
    ...(password !== undefined && { password }),
    ...(role !== undefined && { role }),
    ...(emailVerified !== undefined && { emailVerified })
  }
}

/**
 * Administrative actions on accounts: each checks its caller, then runs between its audit events.
 *
 * Every method that writes goes through `AdminAuditRunner`, so no write can skip the trail; the
 * `admin-audit-bypass` test fails when one does.
 */
@Injectable()
export class AuthAdminService {
  constructor(
    private readonly audit: AdminAuditRunner,
    @Inject(BYMAX_AUTH_ACCOUNT_PROVISIONER) private readonly accounts: IAccountProvisioner,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: Pick<ResolvedOptions, 'roles'>
  ) {}

  /**
   * Creates an account in `tenantId` with no request, session or token.
   *
   * It follows the registration's rules: the password policy, uniqueness, and the `beforeRegister` and
   * `afterRegister` hooks. A role is held to `roles.hierarchy`, and a dashboard
   * administrator may set only a role their own includes. The `auth.user.created` event is
   * recorded before the account is made, and no account is made when it cannot be recorded.
   *
   * @param input - The account to create.
   * @param actor - The caller, from the host's verified token, or the system caller.
   * @param tenantId - The tenant the account belongs to.
   * @returns The new account, and the verification code sent for it, if any.
   * @throws {@link AuthException} `VALIDATION` for a malformed field or an unknown role,
   *   `FORBIDDEN` for a caller who may not act in the tenant or who names a role above their own, `EMAIL_ALREADY_EXISTS` for a taken
   *   address, `AUDIT_UNAVAILABLE` or `AUDIT_FAILED` when the trail cannot record it.
   *   A named parameter (`password`, `role`, `emailVerified`) that is an own accessor or an inherited value is refused with `auth.validation`, and the getter never runs.
   */
  async createUser(
    input: CreateUserInput,
    actor: AdminActorInput,
    tenantId: string
  ): Promise<ProvisionedAccount> {
    const caller = assertActor(actor, { tenantId, requireTenant: true, system: true })
    const user = assertInput(input)
    assertRoleWithinReach(actor, user.role, this.options.roles.hierarchy)
    // The event store's refusal is kept out of the audited action: an account that exists is audited as
    // created, and the caller still receives the refusal once the trail is closed.
    let refusal: unknown
    let account: ProvisionedAccount
    try {
      account = await this.audit.run(
        {
          action: 'auth.user.created',
          actor: caller,
          target: { type: 'user', tenantId },
          details: {
            role: user.role ?? null,
            emailVerified: user.emailVerified === true,
            hasPassword: user.password !== undefined
          }
        },
        async () => {
          const created = await provisioned(this.accounts, { ...user, tenantId })
          refusal = created.refusal
          return created.account
        }
      )
    } catch (error) {
      throw refusal ?? error
    }
    if (refusal !== undefined) throw refusal
    return account
  }
}
