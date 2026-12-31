/**
 * @fileoverview The question every credential check asks about the tenant a credential names: is it usable.
 *
 * @layer Utility
 */

import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { TenantGateService } from '../services/tenant-gate.service'
import { pinned } from './settle'

/**
 * Asks the tenant gate whether `tenantId` is usable, and refuses when there is no gate to ask in `enforce`.
 *
 * With `tenants.mode: 'observe'` and no gate the call admits, as the gate itself does when it counts and
 * returns. With `enforce` a check that cannot be made must not admit.
 *
 * @param options - Resolved module options.
 * @param gate - The tenant gate, or `null` when the host built the caller without one.
 * @param tenantId - The tenant the credential names.
 * @throws {@link AuthException} the gate's own refusal, or `FEATURE_NOT_CONFIGURED` for no gate in `enforce`.
 */
export async function assertTenantUsable(
  options: Pick<ResolvedOptions, 'tenants'>,
  gate: Pick<TenantGateService, 'assertUsable'> | null,
  tenantId: string
): Promise<void> {
  if (gate !== null) {
    await pinned(gate.assertUsable(tenantId))
    return
  }
  if (options.tenants.mode === 'enforce') {
    throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
  }
}
