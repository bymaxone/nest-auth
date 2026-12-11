/**
 * @fileoverview The check a password login runs on the record it reloaded after the password was proved.
 *
 * @layer Utility
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { AuthUser } from '../interfaces/user-repository.interface'
import type { PasswordService } from '../services/password.service'
import { checked, pinned } from './settle'

/**
 * Confirms the record loaded after the password was proved still holds that credential.
 *
 * A different hash is not a refusal by itself: a rehash replaces the hash and leaves the
 * password as it was, so the password is compared against the new one. A record that is gone, or
 * that no longer has a password, is refused as a wrong password is, and is not counted as one.
 *
 * @param passwords - Compares the password against a hash.
 * @param account - The record loaded after the epoch was read.
 * @param proved - The record the password was compared against.
 * @param password - The password the caller presented.
 * @returns The record the checks and the session use.
 */
export async function heldCredential(
  passwords: Pick<PasswordService, 'compare'>,
  account: AuthUser | null,
  proved: AuthUser & { passwordHash: string },
  password: string
): Promise<AuthUser & { passwordHash: string }> {
  const hash = account?.passwordHash
  if (!account || !hash || account.tenantId !== proved.tenantId) {
    throw new AuthException(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
  }
  if (hash !== proved.passwordHash && !(await pinned(passwords.compare(password, hash)))) {
    throw new AuthException(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
  }
  return checked({ ...account, passwordHash: hash })
}
