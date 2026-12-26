/**
 * @fileoverview The helpers the authentication event cases share: racing writes, row comparison,
 * the paging loop and the optional `reset`.
 *
 * Layer: unit. Goal: a helper that cannot fail would make every case that uses it pass for nothing.
 * Mocks: none.
 *
 * @layer Test
 */

import type { AuthEventRecord } from '../server/interfaces/auth-event-repository.interface'
import {
  AuthEventCaseSkipped,
  expectRows,
  expectSameRecord,
  expectThat,
  makeAuthEventKit,
  rowOf,
  together
} from './auth-event-case-kit'
import { createInMemoryAuthEventStore } from './in-memory-auth-event-store'

describe('the authentication event case kit', () => {
  it('expectThat throws its message when the condition is false', () => {
    expect(() => expectThat(false, 'nope')).toThrow('nope')
    expect(() => expectThat(true, 'nope')).not.toThrow()
  })

  it('together waits for every operation and rethrows the first failure', async () => {
    let finished = false
    const slow = (async (): Promise<number> => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      finished = true
      return 1
    })()
    const bad = (async (): Promise<number> => {
      throw new Error('first')
    })()

    await expect(together([bad, slow])).rejects.toThrow('first')
    expect(finished).toBe(true)
    expect(await together([Promise.resolve(1), Promise.resolve(2)])).toEqual([1, 2])
  })

  it('expectRows compares ids in any order and names the sizes on a mismatch', () => {
    expect(() =>
      expectRows([{ id: 'b' }, { id: 'a' }], [{ id: 'a' }, { id: 'b' }], 'm')
    ).not.toThrow()
    expect(() => expectRows([{ id: 'a' }], [{ id: 'b' }], 'm')).toThrow('m: expected 1 rows, got 1')
    expect(() => expectRows([], [{ id: 'b' }], 'm')).toThrow('m: expected 1 rows, got 0')
  })

  it('expectSameRecord names the field that differs, cutting long values', () => {
    const sent = { id: 'x', userAgent: 'u'.repeat(100) } as AuthEventRecord

    expect(() => expectSameRecord({ ...sent }, sent)).not.toThrow()
    expect(() => expectSameRecord({ ...sent, id: 'y' }, sent)).toThrow(
      'id came back as "y", stored as "x"'
    )
    expect(() => expectSameRecord({ ...sent, userAgent: '' }, sent, ['userAgent'])).toThrow(
      '(102 characters)'
    )
    expect(() => expectSameRecord({ ...sent, id: 'y' }, sent, ['userAgent'])).not.toThrow()
  })

  it('rowOf returns the row or fails naming what was missing', () => {
    const row = { id: 'a' } as AuthEventRecord

    expect(rowOf([row], 'a', 'an event')).toBe(row)
    expect(() => rowOf([row], 'b', 'an event')).toThrow('an event must be returned')
  })

  it('resetter returns the adapter reset, or skips, or fails under requireAll', () => {
    const { repository, reset } = createInMemoryAuthEventStore()

    expect(makeAuthEventKit({ repository, reset }, false).resetter()).toBe(reset)
    expect(() => makeAuthEventKit({ repository }, false).resetter()).toThrow(AuthEventCaseSkipped)
    expect(() => makeAuthEventKit({ repository }, true).resetter()).toThrow('requireAll')
  })

  it('pages stops with a failure when the cursor never ends', async () => {
    const { repository } = createInMemoryAuthEventStore()
    const endless = {
      ...repository,
      list: async () => ({ items: [], nextCursor: 'again' })
    }

    await expect(makeAuthEventKit({ repository: endless }, false).pages({})).rejects.toThrow(
      'did not end within 200 pages'
    )
  })

  it('builds events with fresh ids and the kit tenant, platform for the empty tenant', () => {
    const kit = makeAuthEventKit({ repository: createInMemoryAuthEventStore().repository }, false)

    const a = kit.event()
    const platform = kit.event({ tenantId: '' })

    expect(a.id).not.toBe(kit.event().id)
    expect(a.plane).toBe('dashboard')
    expect(platform.plane).toBe('platform')
  })
})
