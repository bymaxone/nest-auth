/**
 * @fileoverview Draws the `jti` of a token and refuses to mint one for an identifier the guards
 * would refuse when the token came back.
 * @layer Utility
 */

import { randomUUID } from '../crypto/captured-crypto'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { assertValidSub, assertValidTenantId } from '../guards/utils/assert-token-type'

/**
 * Draws the `jti` of a token, refusing first to mint one for an identifier the guards would refuse when the token came back.
 *
 * A user id or a tenant id comes from the host's repository. One with a control character, or past
 * the length the guards admit, would be signed and handed to the client, and every request after
 * that would answer `TOKEN_INVALID`: a sign-in that looks like it worked. It is refused here, before
 * anything is signed or stored, with `INTERNAL` because the fault is the host's data and not the
 * caller's credentials.
 *
 * @param sub - The user id the token is for.
 * @param tenantId - The tenant id, on the dashboard plane only.
 * @returns A fresh token id.
 * @throws {@link AuthException} with `INTERNAL` when either would fail the guards.
 */
export function mintJti(sub: string, tenantId?: string): string {
  try {
    assertValidSub(sub)
    if (tenantId !== undefined) assertValidTenantId(tenantId)
  } catch {
    throw new AuthException(AUTH_ERROR_CODES.INTERNAL)
  }
  return randomUUID()
}
