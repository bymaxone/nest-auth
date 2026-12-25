/**
 * @fileoverview The implementation behind `BYMAX_AUTH_PLATFORM_PASSWORD_PREPARER`.
 *
 * @layer Utility
 */

import type { IPlatformPasswordPreparer } from '../interfaces/platform-password-preparer.interface'
import type { PasswordService } from '../services/password.service'
import { pinned } from './settle'

/**
 * Builds the preparer the `admin` subpath receives, from the password service of the same module.
 *
 * @param passwords - The module's password service.
 * @returns An object with the one method the subpath may call; the service itself stays internal.
 */
export function preparerOf(
  passwords: Pick<PasswordService, 'assertAcceptable' | 'hash'>
): IPlatformPasswordPreparer {
  return {
    prepare: async (plain: string, field: string): Promise<string> => {
      await pinned(passwords.assertAcceptable(plain, field))
      const hash = await pinned(passwords.hash(plain))
      return hash
    }
  }
}
