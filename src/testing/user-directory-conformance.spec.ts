/**
 * @fileoverview The user directory kit run against the in-memory store, against adapters that lack
 * an optional write, and through its runner.
 *
 * @layer Testing
 */

import { createInMemoryUserDirectoryStore } from './in-memory-user-directory-store'
import { UserDirectoryCaseSkipped } from './user-directory-case-kit'
import {
  runUserDirectoryPortConformance,
  userDirectoryConformanceCaseNames,
  userDirectoryPortConformanceCases
} from './user-directory-conformance'
import type { UserDirectoryPortAdapter } from './user-directory-conformance.types'

const withoutWrites = (): UserDirectoryPortAdapter => {
  const { adapter } = createInMemoryUserDirectoryStore()
  const {
    updateRole: _r,
    updateStatusGuarded: _s,
    deleteGuarded: _d,
    updateEmailVerifiedGuarded: _e,
    ...readOnly
  } = adapter.directory
  return { ...adapter, directory: readOnly }
}

describe('user directory conformance kit', () => {
  it('passes every case on the in-memory store, with requireAll', async () => {
    const { adapter } = createInMemoryUserDirectoryStore()

    const report = await runUserDirectoryPortConformance(adapter, { requireAll: true })

    expect(report.results.filter((r) => r.status !== 'passed')).toEqual([])
    expect(report.results.map((r) => r.name)).toEqual([...userDirectoryConformanceCaseNames])
    expect(report).toMatchObject({
      passed: userDirectoryConformanceCaseNames.length,
      failed: 0,
      skipped: 0
    })
  })

  it('runs on a store that is never reset, since every case uses fresh tenants', async () => {
    const { adapter } = createInMemoryUserDirectoryStore()
    const { reset: _reset, ...withoutReset } = adapter

    const report = await runUserDirectoryPortConformance(withoutReset)

    expect(report).toMatchObject({ failed: 0, skipped: 0 })
  })

  it('skips the write cases for an adapter without the optional writes', async () => {
    const report = await runUserDirectoryPortConformance(withoutWrites())

    const skipped = report.results.filter((r) => r.status === 'skipped')
    expect(skipped.map((r) => r.name)).toEqual(
      userDirectoryConformanceCaseNames.filter((n) => n.startsWith('write.'))
    )
    expect(skipped.map((r) => r.error)).toEqual(
      skipped.map((r) =>
        r.name.startsWith('write.email-verified') || r.name.endsWith('two-verified-writes-one-wins')
          ? 'needs the optional `updateEmailVerifiedGuarded`'
          : r.name.startsWith('write.delete') || r.name.endsWith('two-removals-keep-an-admin')
            ? 'needs the optional `deleteGuarded`'
            : r.name.startsWith('write.status') || r.name.endsWith('two-blocks-keep-an-admin')
              ? 'needs the optional `updateStatusGuarded`'
              : 'needs the optional `updateRole`'
      )
    )
    expect(report).toMatchObject({
      failed: 0,
      passed: userDirectoryConformanceCaseNames.length - skipped.length
    })
  })

  it('accepts rows that carry every optional safe field of an account', async () => {
    const { adapter } = createInMemoryUserDirectoryStore()
    const extra = { oauthProvider: 'google', oauthProviderId: 'g-1', lastLoginAt: new Date(0) }
    const { list, listAcrossTenants } = adapter.directory
    const widen = (page: Awaited<ReturnType<typeof list>>): typeof page => ({
      ...page,
      items: page.items.map((row) => ({ ...row, ...extra }))
    })
    const directory = {
      ...adapter.directory,
      list: async (p: Parameters<typeof list>[0]) => widen(await list(p)),
      listAcrossTenants: async (p: Parameters<NonNullable<typeof listAcrossTenants>>[0]) =>
        widen(await (listAcrossTenants as NonNullable<typeof listAcrossTenants>)(p))
    }

    const report = await runUserDirectoryPortConformance(
      { ...adapter, directory },
      { requireAll: true }
    )

    expect(report.failed).toBe(0)
  })

  it('skips the across-tenants read cases for an adapter without those methods', async () => {
    const { adapter } = createInMemoryUserDirectoryStore()
    const { listAcrossTenants: _list, countAcrossTenants: _count, ...rest } = adapter.directory

    const report = await runUserDirectoryPortConformance({ ...adapter, directory: rest })

    expect(report.results.filter((r) => r.status === 'skipped')).toEqual([
      {
        name: 'read.across-tenants-list',
        status: 'skipped',
        error: 'needs the optional `listAcrossTenants`'
      },
      {
        name: 'read.across-tenants-tie',
        status: 'skipped',
        error: 'needs the optional `listAcrossTenants`'
      },
      {
        name: 'read.across-tenants-count',
        status: 'skipped',
        error: 'needs the optional `countAcrossTenants`'
      }
    ])
    expect(report.failed).toBe(0)
  })

  it('lists the tie case when the adapter has seedWithId', () => {
    const { adapter } = createInMemoryUserDirectoryStore()

    const names = userDirectoryPortConformanceCases(adapter).map((c) => c.name)

    expect(names).toEqual([...userDirectoryConformanceCaseNames])
    expect(names).toContain('read.across-tenants-tie')
  })

  describe('an adapter without seedWithId', () => {
    const withoutSeedWithId = (): UserDirectoryPortAdapter => {
      const { seedWithId: _seedWithId, ...rest } = createInMemoryUserDirectoryStore().adapter
      return rest
    }

    it.each([false, true])(
      'does not list the tie case, and every listed case resolves when run directly (requireAll %s)',
      async (requireAll) => {
        const listed = userDirectoryPortConformanceCases(withoutSeedWithId(), { requireAll })

        expect(listed.map((c) => c.name)).toEqual(
          userDirectoryConformanceCaseNames.filter((n) => n !== 'read.across-tenants-tie')
        )
        for (const c of listed) await expect(c.run()).resolves.toBeUndefined()
      }
    )

    it.each([false, true])(
      'reports no failed and no skipped case, and no result for the tie case (requireAll %s)',
      async (requireAll) => {
        const report = await runUserDirectoryPortConformance(withoutSeedWithId(), { requireAll })

        expect(report.results.map((r) => r.name)).not.toContain('read.across-tenants-tie')
        expect(report).toMatchObject({
          failed: 0,
          skipped: 0,
          passed: userDirectoryConformanceCaseNames.length - 1
        })
      }
    )
  })

  it('fails the tie case without listAcrossTenants under requireAll', async () => {
    const { adapter } = createInMemoryUserDirectoryStore()
    const { listAcrossTenants: _list, ...rest } = adapter.directory

    const report = await runUserDirectoryPortConformance(
      { ...adapter, directory: rest },
      { requireAll: true }
    )

    expect(report.results.find((r) => r.name === 'read.across-tenants-tie')).toEqual({
      name: 'read.across-tenants-tie',
      status: 'failed',
      error: 'the adapter has no `listAcrossTenants`, and requireAll is set'
    })
  })

  it('fails instead of skipping when requireAll is set', async () => {
    const report = await runUserDirectoryPortConformance(withoutWrites(), { requireAll: true })

    const failed = report.results.filter((r) => r.status === 'failed')
    expect(failed.length).toBeGreaterThan(0)
    expect(failed.map((r) => r.error)).toContain(
      'the adapter has no `updateRole`, and requireAll is set'
    )
    expect(failed.map((r) => r.error)).toContain(
      'the adapter has no `updateStatusGuarded`, and requireAll is set'
    )
    expect(failed.map((r) => r.error)).toContain(
      'the adapter has no `updateEmailVerifiedGuarded`, and requireAll is set'
    )
    expect(report.skipped).toBe(0)
  })

  it('rejects a skipped case with a named UserDirectoryCaseSkipped when it is run directly', async () => {
    const only = userDirectoryPortConformanceCases(withoutWrites()).find(
      (c) => c.name === 'write.role.last-admin'
    )

    const error = await only?.run().catch((e: unknown) => e)

    expect(error).toBeInstanceOf(UserDirectoryCaseSkipped)
    expect(error).toMatchObject({
      name: 'UserDirectoryCaseSkipped',
      message: 'needs the optional `updateRole`'
    })
  })

  it('reports a thrown value that is not an Error by its text', async () => {
    const { adapter } = createInMemoryUserDirectoryStore()
    const broken: UserDirectoryPortAdapter = {
      ...adapter,
      seed: () => Promise.reject('refused'),
      seedWithId: () => Promise.reject('refused')
    }

    const report = await runUserDirectoryPortConformance(broken)

    expect(report.results.every((r) => r.status === 'failed' && r.error === 'refused')).toBe(true)
  })

  it('empties the store before each case when the adapter has a reset', async () => {
    const { adapter } = createInMemoryUserDirectoryStore()
    let resets = 0
    const counting: UserDirectoryPortAdapter = {
      ...adapter,
      reset: async () => {
        resets += 1
        await adapter.reset?.()
      }
    }

    await runUserDirectoryPortConformance(counting)

    expect(resets).toBe(userDirectoryConformanceCaseNames.length)
  })
})
