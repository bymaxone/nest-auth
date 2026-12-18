/**
 * @fileoverview Reads the accounts a workspace read names, by id, inside one tenant.
 *
 * @layer Utility
 */

import type { IUserRepository, SafeAuthUser } from '../interfaces/user-repository.interface'
import { mapBounded } from './bounded-all'
import { applyFunction } from './captured-builtins'
import { checked, pinned } from './settle'

/** The most ids one `findManyByIds` call carries. */
export const MAX_IDS_PER_BATCH = 100

/**
 * Reads the accounts of one tenant by id.
 *
 * Only an account of this tenant that was asked for is kept, whatever the repository answered, so a
 * host that forgot to scope a batch read does not leak another tenant's row. Without
 * `findManyByIds` the ids are read one by one, at most ten in flight; with it, in batches of
 * {@link MAX_IDS_PER_BATCH}, so no call exceeds the bound the port documents however many ids a
 * page names.
 *
 * @param users - The guarded user repository.
 * @param tenantId - The tenant every account must belong to.
 * @param userIds - The ids asked for, in any order and with repeats.
 * @returns The accounts found, by id; an id with no account is absent.
 */
export async function readTenantAccounts(
  users: IUserRepository,
  tenantId: string,
  userIds: readonly string[]
): Promise<Map<string, SafeAuthUser>> {
  const ids = [...new Set(userIds)]
  const asked = new Set(ids)
  if (ids.length === 0) return checked(new Map<string, SafeAuthUser>())
  const found: Array<SafeAuthUser | null> = await pinned(readFound(users, tenantId, ids))
  const accounts = new Map<string, SafeAuthUser>()
  for (const account of found) {
    if (account !== null && account.tenantId === tenantId && asked.has(account.id)) {
      accounts.set(account.id, account)
    }
  }
  return checked(accounts)
}

/** Asks the repository for the ids, in the way it supports. */
async function readFound(
  users: IUserRepository,
  tenantId: string,
  ids: readonly string[]
): Promise<Array<SafeAuthUser | null>> {
  const { findManyByIds } = users
  if (findManyByIds === undefined) {
    return checked(await pinned(mapBounded(ids, (id) => users.findById({ id, tenantId }))))
  }
  const batches: string[][] = []
  for (let start = 0; start < ids.length; start += MAX_IDS_PER_BATCH) {
    batches.push(ids.slice(start, start + MAX_IDS_PER_BATCH))
  }
  const answers = await pinned(
    mapBounded(
      batches,
      (batch) =>
        applyFunction(findManyByIds, users, [{ tenantId, ids: batch }]) as Promise<SafeAuthUser[]>
    )
  )
  return checked(answers.flat())
}
