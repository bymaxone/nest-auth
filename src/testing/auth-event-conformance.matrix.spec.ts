/**
 * @fileoverview The matrix of the authentication event port: each wrong store of the table fails the
 * case that names it and the cases the row lists, and no other; the sound store passes every case.
 *
 * Each case runs on an emptied store, so that what a wrong store fails does not depend on the random day an
 * earlier case drew.
 *
 * Layer: unit. Goal: a case that cannot fail, or one that fails for a rule it does not name, is found.
 * Mocks: none; the stores are built from the reference store and `__tests__/broken-auth-event-store.ts`.
 *
 * @layer Test
 */

import { brokenAuthEventAdapter } from './__tests__/broken-auth-event-store'
import { MATRIX } from './__tests__/auth-event-matrix-rows'
import {
  authEventConformanceCaseNames,
  authEventPortConformanceCases,
  runAuthEventPortConformance
} from './auth-event-conformance'

describe('the authentication event port matrix', () => {
  it.each(MATRIX)('$failsIn rejects: $wrongStore', async ({ defects, failsIn, alsoFails }) => {
    const adapter = brokenAuthEventAdapter(defects)
    const failed: string[] = []
    for (const c of authEventPortConformanceCases(adapter)) {
      await adapter.reset?.()
      await c.run().catch(() => failed.push(c.name))
    }

    expect(failed.sort()).toEqual([failsIn, ...(alsoFails ?? []).map((a) => a.name)].sort())
  })

  it('has a row for every case', () => {
    const named = new Set(MATRIX.map((row) => row.failsIn))

    expect(authEventConformanceCaseNames.filter((name) => !named.has(name))).toEqual([])
  })

  it('passes every case on the sound store', async () => {
    const report = await runAuthEventPortConformance(brokenAuthEventAdapter([]))

    expect(report.results.filter((r) => r.status !== 'passed')).toEqual([])
  })
})
