/**
 * @fileoverview The user deletion kit run against a repository that lacks a scheduled-deletion
 * method: the cases that need it are skipped, never counted as passed, and fail under requireAll.
 *
 * @layer Testing
 */

import { createInMemoryUserDeletionStore } from './in-memory-user-deletion-store'
import { runUserDeletionPortConformance } from './user-deletion-conformance'
import type { UserDeletionPortAdapter } from './user-deletion-conformance.types'

const without = (
  method: 'scheduleDeletion' | 'cancelScheduledDeletion' | 'beginDeletion'
): UserDeletionPortAdapter => {
  const { adapter } = createInMemoryUserDeletionStore()
  const { [method]: _left, ...repository } = adapter.repository
  return { ...adapter, repository }
}

describe('user deletion conformance kit on a partial repository', () => {
  it('skips the cases that need the missing method and reports them apart from the passed', async () => {
    const report = await runUserDeletionPortConformance(without('beginDeletion'))

    const skipped = report.results.filter((r) => r.status === 'skipped')
    expect(skipped.length).toBeGreaterThan(0)
    expect(skipped.every((r) => r.error === 'needs the optional `beginDeletion`')).toBe(true)
    expect(report.failed).toBe(0)
    expect(report.passed + report.skipped).toBe(report.results.length)
    expect(report.skipped).toBe(skipped.length)
  })

  it.each(['scheduleDeletion', 'cancelScheduledDeletion', 'beginDeletion'] as const)(
    'fails every case that needs %s under requireAll, and skips none',
    async (method) => {
      const report = await runUserDeletionPortConformance(without(method), { requireAll: true })

      const failed = report.results.filter((r) => r.status === 'failed')
      expect(failed.length).toBeGreaterThan(0)
      expect(
        failed.every(
          (r) => r.error === `the repository has no \`${method}\`, and requireAll is set`
        )
      ).toBe(true)
      expect(report.skipped).toBe(0)
    }
  )

  it('skips the whole list on a repository with none of the three methods', async () => {
    const { adapter } = createInMemoryUserDeletionStore()
    const { findById } = adapter.repository

    const report = await runUserDeletionPortConformance({ ...adapter, repository: { findById } })

    expect(report).toMatchObject({ passed: 0, failed: 0, skipped: report.results.length })
  })
})
