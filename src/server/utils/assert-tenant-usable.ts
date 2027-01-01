/**
 * @fileoverview The question every credential check asks about the tenant a credential names: is it usable.
 *
 * @layer Utility
 */

import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { TenantGateService } from '../services/tenant-gate.service'
import { assertRotatableTenant, type RefreshSession } from './refresh-session'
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

/**
 * Judges the tenant of a dashboard refresh before anything is written: the seed's, the grace
 * record's when the live key is gone, then the gate's question about whichever record will mint
 * the next session.
 *
 * Asked BEFORE the rotation script: on a grace use the script consumes the grace pointer, so a
 * refusal after it would leave the retry nothing to recover from and read it as a replay.
 *
 * A record that names no user is the placeholder `readSeedSession` returns when neither the live
 * key nor a grace pointer is there. Nothing can be rotated from it, so the gate is not asked.
 * Outside `enforce` the gate refuses nothing.
 *
 * @param gate - The tenant gate, or `null` when the host built the service without one.
 * @param seed - The session read for the presented token, or the placeholder.
 * @param grace - The record the grace pointer holds, or `null` when there is no pointer.
 * @throws {@link AuthException} with `REFRESH_TOKEN_INVALID` for a record that names a user and
 *   no tenant, or with the gate's tenant refusal in `enforce`.
 */
export async function assertRefreshTenantUsable(
  gate: Pick<TenantGateService, 'assertUsable'> | null,
  seed: RefreshSession,
  grace: RefreshSession | null
): Promise<void> {
  assertRotatableTenant(seed)
  if (grace !== null) assertRotatableTenant(grace)
  const session = grace ?? seed
  if (gate === null || session.userId === '') return
  await pinned(gate.assertUsable(session.tenantId))
}
