/**
 * @fileoverview The in-memory user directory store's blocked-status rule: a status is blocked when it
 * equals an entry of `blockedStatuses` ignoring letter case, as sign-in decides it.
 *
 * @layer Testing
 */

import { createInMemoryUserDirectoryStore } from './in-memory-user-directory-store'
import type { UserDirectorySeed } from './user-directory-conformance.types'

const seedOf = (over: Partial<UserDirectorySeed> = {}): UserDirectorySeed => ({
  tenantId: 't1',
  email: 'a@x.test',
  name: 'Ada',
  role: 'member',
  status: 'active',
  emailVerified: true,
  mfaEnabled: false,
  createdAt: new Date('2030-01-01T00:00:00Z'),
  ...over
})

const guard = { protectedRole: 'admin', blockedStatuses: ['SUSPENDED'] }

describe('in-memory user directory store, blocked status in another letter case', () => {
  // Scenario: the status written spells a blocked entry in another case, and no other admin holds the role.
  // Expected: the write is refused as the last admin.
  it('refuses to block the only admin with a status that differs from the entry in case', async () => {
    const store = createInMemoryUserDirectoryStore()
    const row = await store.seed(seedOf({ role: 'admin' }))
    const answer = await store.directory.updateStatusGuarded?.({
      ...guard,
      tenantId: 't1',
      userId: row.id,
      expectedRole: 'admin',
      expectedStatus: 'active',
      status: 'suspended'
    })

    expect(answer).toBe('last_admin')
  })

  // Scenario: the other admin is stored with a blocked status in another case than the entry.
  // Expected: it does not count as a holder, for a status write and for a role write.
  it('does not count another admin whose blocked status differs from the entry in case', async () => {
    const store = createInMemoryUserDirectoryStore()
    const row = await store.seed(seedOf({ role: 'admin' }))
    await store.seed(seedOf({ email: 'b@x.test', role: 'admin', status: 'suspended' }))
    const base = { ...guard, tenantId: 't1', userId: row.id, expectedRole: 'admin' }

    expect(
      await store.directory.updateStatusGuarded?.({
        ...base,
        expectedStatus: 'active',
        status: 'SUSPENDED'
      })
    ).toBe('last_admin')
    expect(
      await store.directory.updateRole?.({ ...base, expectedStatus: 'active', role: 'member' })
    ).toBe('last_admin')
  })

  // Scenario: the account to remove is already blocked in another case than the entry, and another admin
  // is blocked too. Expected: the removal is allowed, since the target is blocked and holds nothing.
  it('removes an admin that is already blocked in another case than the entry', async () => {
    const store = createInMemoryUserDirectoryStore()
    const row = await store.seed(seedOf({ role: 'admin', status: 'suspended' }))
    const answer = await store.directory.deleteGuarded?.({
      ...guard,
      tenantId: 't1',
      userId: row.id,
      expectedRole: 'admin'
    })

    expect(answer).toBe('ok')
  })

  // Scenario: removing the only active admin while another admin is blocked in another case.
  // Expected: the removal is refused as the last admin.
  it('does not count a blocked admin in another case as the holder that lets a removal pass', async () => {
    const store = createInMemoryUserDirectoryStore()
    const row = await store.seed(seedOf({ role: 'admin' }))
    await store.seed(seedOf({ email: 'b@x.test', role: 'admin', status: 'suspended' }))
    const answer = await store.directory.deleteGuarded?.({
      ...guard,
      tenantId: 't1',
      userId: row.id,
      expectedRole: 'admin'
    })

    expect(answer).toBe('last_admin')
  })

  // Scenario: another admin holds a status that is no blocked entry in any case. Expected: it is a holder.
  it('counts another admin whose status matches no entry in any case', async () => {
    const store = createInMemoryUserDirectoryStore()
    const row = await store.seed(seedOf({ role: 'admin' }))
    await store.seed(seedOf({ email: 'b@x.test', role: 'admin', status: 'pending' }))
    const answer = await store.directory.updateStatusGuarded?.({
      ...guard,
      tenantId: 't1',
      userId: row.id,
      expectedRole: 'admin',
      expectedStatus: 'active',
      status: 'suspended'
    })

    expect(answer).toBe('ok')
  })
})
