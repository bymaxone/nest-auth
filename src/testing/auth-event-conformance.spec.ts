/**
 * @fileoverview The runner of the authentication event port kit: its report, its case list, how a
 * skipped case and a case that throws something other than an error are reported, and `requireAll`.
 *
 * Layer: unit. Goal: the report says what each case did and never throws for a broken rule.
 * Mocks: none; the stores are built from the reference store.
 *
 * @layer Test
 */

import type { IAuthEventRepository } from '../server/interfaces/auth-event-repository.interface'
import {
  authEventConformanceCaseNames,
  authEventPortConformanceCases,
  runAuthEventPortConformance
} from './auth-event-conformance'
import { AuthEventCaseSkipped } from './auth-event-case-kit'
import { createInMemoryAuthEventStore } from './in-memory-auth-event-store'

describe('runAuthEventPortConformance', () => {
  it('passes every case on the reference store', async () => {
    const { adapter } = createInMemoryAuthEventStore()

    const report = await runAuthEventPortConformance(adapter, { requireAll: true })

    expect(report).toMatchObject({
      failed: 0,
      skipped: 0,
      passed: authEventConformanceCaseNames.length
    })
    expect(report.results.map((r) => r.name)).toEqual([...authEventConformanceCaseNames])
  })

  it('lists the cases under the names the report uses, each once', () => {
    const { repository } = createInMemoryAuthEventStore()

    const names = authEventPortConformanceCases({ repository }).map((c) => c.name)

    expect(names).toEqual([...authEventConformanceCaseNames])
    expect(new Set(names).size).toBe(names.length)
  })

  it('reports a case that throws the skip as skipped', async () => {
    const base = createInMemoryAuthEventStore().repository
    const repository: IAuthEventRepository = {
      ...base,
      append: async () => {
        throw new AuthEventCaseSkipped('append')
      }
    }

    const report = await runAuthEventPortConformance({ repository })

    expect(report.results[0]).toMatchObject({ status: 'skipped' })
    expect(report.skipped).toBeGreaterThan(0)
  })

  it('reports a thrown value that is not an error by its text', async () => {
    const base = createInMemoryAuthEventStore().repository
    const repository: IAuthEventRepository = {
      ...base,
      append: async () => {
        throw 'plain text'
      }
    }

    const report = await runAuthEventPortConformance({ repository })

    expect(report.results[0]).toEqual({
      name: 'append.round-trip',
      status: 'failed',
      error: 'plain text'
    })
  })
})
