/**
 * @fileoverview The order a sign-in reads an account in: the token epoch first, the record second.
 *
 * @layer Utility
 */

import type { AuthUser, IUserRepository } from '../interfaces/user-repository.interface'
import type { TokenManagerService } from '../services/token-manager.service'
import { checked, pinned, started } from './settle'

/**
 * Reads the account's token epoch and then its record.
 *
 * The order is the point: a revocation that finishes after the epoch was read is seen by the
 * session write, and one that finished before it is already in the record the checks run on.
 *
 * `beforeLoad` runs after the epoch read has started and before it is awaited, so the wait it
 * adds (an append to the event store can take up to `events.timeoutMs`) is inside that window: a
 * revocation that finishes during it bumps an epoch the session write then refuses. A failure of
 * the epoch read is raised only after `beforeLoad` settled, so what it stored stays stored.
 *
 * @param tokens - Reads the epoch.
 * @param repo - Loads the record, scoped by tenant.
 * @param ref - The account the sign-in resolved.
 * @param reload - `false` for an account this very request created: `ref` is the record and no
 *   second read is made. A revocation during `beforeLoad` is not in `ref`; it is in the epoch.
 * @param beforeLoad - Work that must finish before the sign-in goes on, such as recording the
 *   account's registration.
 * @returns The epoch to pass to the session write, and the record, or `null` when it is gone.
 */
export async function readEpochThenLoad(
  tokens: Pick<TokenManagerService, 'readEpoch'>,
  repo: Pick<IUserRepository, 'findById'>,
  ref: AuthUser,
  reload = true,
  beforeLoad?: () => Promise<void>
): Promise<{ epoch: number; account: AuthUser | null }> {
  const pendingEpoch = started(tokens.readEpoch(ref.id, ref.tenantId, 'dashboard'))
  if (beforeLoad) await pinned(beforeLoad())
  const epoch = (await pinned(pendingEpoch)).value
  const account = reload ? await pinned(repo.findById({ id: ref.id, tenantId: ref.tenantId })) : ref
  return checked({ epoch, account })
}
