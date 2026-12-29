/**
 * @fileoverview Recognises the typed 503 of a tenant registry that could not answer.
 *
 * @layer Utility
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'

/**
 * Whether `error` is the typed 503 of a tenant registry that could not answer.
 *
 * @param error - A caught value.
 * @returns `true` for an `AuthException` carrying `auth.tenant_registry_unavailable`.
 */
export function isRegistryUnavailable(error: unknown): boolean {
  if (!(error instanceof AuthException)) return false
  const body = error.getResponse() as { error?: { code?: unknown } }
  return body.error?.code === AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE
}
