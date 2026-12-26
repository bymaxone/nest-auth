/**
 * @fileoverview The user deletion kit run against the in-memory store, against repositories that lack
 * a method, and through its runner.
 *
 * @layer Testing
 */

import { createInMemoryUserDeletionStore } from './in-memory-user-deletion-store'
import {
  runUserDeletionPortConformance,
  userDeletionConformanceCaseNames,
  userDeletionPortConformanceCases
} from './user-deletion-conformance'

describe('user deletion conformance kit', () => {
  it('passes every case on the in-memory store, with requireAll', async () => {
    const { adapter } = createInMemoryUserDeletionStore()

    const report = await runUserDeletionPortConformance(adapter, { requireAll: true })

    expect(report.results.filter((r) => r.status !== 'passed')).toEqual([])
    expect(report.results.map((r) => r.name)).toEqual([...userDeletionConformanceCaseNames])
    expect(report).toMatchObject({
      passed: userDeletionConformanceCaseNames.length,
      failed: 0,
      skipped: 0
    })
  })

  it('lists the same cases the runner runs', () => {
    const { adapter } = createInMemoryUserDeletionStore()

    expect(userDeletionPortConformanceCases(adapter).map((c) => c.name)).toEqual([
      ...userDeletionConformanceCaseNames
    ])
  })
})
