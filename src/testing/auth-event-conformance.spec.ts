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
  it('passes a sound store that already holds platform events of the same day', async () => {
    const random = jest.spyOn(Math, 'random')
    const day = Date.UTC(2010, 6, 15)
    const { adapter, repository } = createInMemoryAuthEventStore()
    const platform = (at: number): Promise<void> =>
      repository.append({
        id: '00000000-0000-4000-8000-00000000000' + (at % 10),
        at: new Date(day + at).toISOString(),
        type: 'login',
        plane: 'platform',
        tenantId: '',
        userId: null,
        email: null,
        reason: null,
        ip: '203.0.113.99',
        userAgent: 'seed',
        sessionFamily: null,
        via: 'password'
      })
    await platform(60_000)
    await platform(3_600_000)
    const wanted = [
      'count-reason.scope',
      'count-reason.plane-is-not-a-group',
      'count-ip.scope',
      'count-ip.same-id-on-two-planes',
      'purge.platform-scope'
    ]

    try {
      const cases = authEventPortConformanceCases(adapter).filter((c) => wanted.includes(c.name))
      for (const c of cases) {
        random.mockReturnValueOnce(0.5).mockReturnValueOnce(0.5).mockReturnValueOnce(0.5)
        await c.run()
      }
      expect(cases).toHaveLength(wanted.length)
    } finally {
      jest.restoreAllMocks()
    }
  })
  it.each([
    ['no options', undefined],
    ['empty options', {}],
    ['requireAll false', { requireAll: false }]
  ])('skips a case that needs reset when given %s', async (_label, options) => {
    const { repository } = createInMemoryAuthEventStore()
    const found = authEventPortConformanceCases({ repository }, options).find(
      (c) => c.name === 'purge.unscoped-all-tenants'
    )

    await expect(found?.run()).rejects.toBeInstanceOf(AuthEventCaseSkipped)
  })

  it('fails a case that needs reset when requireAll is true', async () => {
    const { repository } = createInMemoryAuthEventStore()
    const found = authEventPortConformanceCases({ repository }, { requireAll: true }).find(
      (c) => c.name === 'purge.unscoped-all-tenants'
    )

    const error: unknown = await found?.run().catch((caught: unknown) => caught)

    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(AuthEventCaseSkipped)
    expect((error as Error).message).toContain('requireAll')
  })
})
