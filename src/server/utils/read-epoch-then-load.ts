/**
 * @fileoverview The order a sign-in reads an account in: the token epoch first, the record second.
 *
 * @layer Utility
 */

import { checked, pinned } from './settle'
import type { AuthUser, IUserRepository } from '../interfaces/user-repository.interface'
import type { TokenManagerService } from '../services/token-manager.service'

/**
 * Reads the account's token epoch and then its record.
 *
 * The order is the point: a revocation that finishes after the epoch was read is seen by the
 * session write, and one that finished before it is already in the record the checks run on.
 *
 * @param tokens - Reads the epoch.
 * @param repo - Loads the record, scoped by tenant.
 * @param ref - The account the sign-in resolved.
 * @param reload - `false` for an account this very request created: nothing could have revoked it,
 *   so `ref` is the record and no second read is made.
 * @returns The epoch to pass to the session write, and the record, or `null` when it is gone.
 */
export async function readEpochThenLoad(
  tokens: Pick<TokenManagerService, 'readEpoch'>,
  repo: Pick<IUserRepository, 'findById'>,
  ref: AuthUser,
  reload = true
): Promise<{ epoch: number; account: AuthUser | null }> {
  const epoch = await pinned(tokens.readEpoch(ref.id, ref.tenantId, 'dashboard'))
  const account = reload ? await pinned(repo.findById({ id: ref.id, tenantId: ref.tenantId })) : ref
  return checked({ epoch, account })
}
