/**
 * @fileoverview The narrow contract the `admin` subpath uses to create an account with no request.
 *
 * @layer Interface
 */

import type { CodeDelivery } from '../../shared/types/code-delivery.types'
import type { SafeAuthUser } from './user-repository.interface'

/** What an account created without a request is made of. */
export interface ProvisionAccountInput {
  /** Address of the account. Trimmed and lowercased before it is stored. */
  email: string
  /** Display name, 2 to 128 characters with no control character. */
  name: string
  /** The tenant the account belongs to. */
  tenantId: string
  /**
   * The initial password, subject to the same policy as a registration. Absent: the account is
   * created with no password and cannot sign in with one until it has one set.
   */
  password?: string
  /** The initial role: a key of `roles.hierarchy`. Absent: the repository's default. */
  role?: string
  /**
   * Whether the address is already verified. `true` skips the verification code; absent or
   * `false` follows `emailVerification.required`, as a registration does.
   */
  emailVerified?: boolean
}

/** The account that was created, and the code sent for it, if one was. */
export interface ProvisionedAccount {
  /** The new account, without its secrets. */
  user: SafeAuthUser
  /** The verification code sent for the address, when the deployment requires one. */
  emailVerification?: CodeDelivery
}

/**
 * Creates an account the way a registration does, without a request, a session or a token.
 *
 * It runs the registration's checks, policy and `beforeRegister`/`afterRegister` hooks. It is the
 * only way to reach the password hashing from outside the library, which keeps `PasswordService`
 * internal.
 */
export interface IAccountProvisioner {
  /**
   * @param input - The account to create.
   * @returns The created account.
   * @throws {@link AuthException} `VALIDATION` for a malformed field or an unknown role,
   *   `EMAIL_ALREADY_EXISTS` for a taken address, `FORBIDDEN` when `beforeRegister` refuses.
   */
  provisionAccount(input: ProvisionAccountInput): Promise<ProvisionedAccount>
}
