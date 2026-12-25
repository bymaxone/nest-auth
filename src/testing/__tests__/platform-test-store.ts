/**
 * @fileoverview A platform user store for specs, built the way a host builds it: with its own error for a
 * taken address. Spec-only.
 *
 * @layer Testing
 */

import { AUTH_ERROR_CODES } from '../../server/errors/auth-error-codes'
import { AuthException } from '../../server/errors/auth-exception'
import { createInMemoryPlatformUserStore } from '../in-memory-platform-user-store'

/** An empty in-memory platform user store whose taken-address error is the library's `AuthException`. */
export const makeStore = (): ReturnType<typeof createInMemoryPlatformUserStore> =>
  createInMemoryPlatformUserStore({
    emailTaken: () => new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
  })
