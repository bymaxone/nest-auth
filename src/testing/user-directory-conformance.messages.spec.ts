/**
 * @fileoverview The failure message of every user directory kit assertion, pinned: a directory
 * that breaks exactly one rule makes the matching case fail with exactly the message the table
 * holds.
 *
 * @layer Testing
 */

import { createInMemoryUserDirectoryStore } from './in-memory-user-directory-store'
import { userDirectoryPortConformanceCases } from './user-directory-conformance'
import type { UserDirectorySeed } from './user-directory-conformance.types'
import { ROWS, type Row } from './__tests__/user-directory-message-rows'

/** Runs the named case against the directory the row builds, and answers how it failed. */
async function failureOf(row: Row): Promise<string> {
  const store = createInMemoryUserDirectoryStore()
  const seen = new Set<string>()
  const seeded = new Map<string, UserDirectorySeed>()
  const seed: typeof store.adapter.seed = async (account) => {
    seen.add(account.tenantId)
    const stored = await store.adapter.seed(account)
    seeded.set(stored.id, account)
    return stored
  }
  const seedWithId: typeof store.adapter.seedWithId = async (account, id) => {
    seen.add(account.tenantId)
    const stored = await (store.adapter.seedWithId as NonNullable<typeof store.adapter.seedWithId>)(
      account,
      id
    )
    seeded.set(stored.id, account)
    return stored
  }
  const directory = {
    ...store.directory,
    ...row.mutate(
      store.directory,
      () => [...seen],
      () => seeded
    )
  }
  const found = userDirectoryPortConformanceCases(
    { ...store.adapter, seed, seedWithId, directory },
    { requireAll: true }
  ).find((c) => c.name === row.name)
  return (
    (await found?.run().then(
      () => 'the case passed',
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    )) ?? 'no such case'
  )
}

describe('every user directory kit assertion fails with its own message', () => {
  it.each(ROWS.map((row) => [`${row.name}: ${row.why}`, row] as const))(
    '%s',
    async (_label, row) => {
      expect(await failureOf(row)).toBe(row.message)
    }
  )
})
