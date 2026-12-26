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
  expectOrder,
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
    expect(() => makeAuthEventKit({ repository }, false).resetter()).toThrow(
      'needs the optional `reset`'
    )
    expect(() => makeAuthEventKit({ repository }, true).resetter()).toThrow('requireAll')
  })

  it('a skipped case is named, and says which optional hook it needs', () => {
    const skipped = new AuthEventCaseSkipped('purge')

    expect(skipped).toBeInstanceOf(Error)
    expect(skipped.name).toBe('AuthEventCaseSkipped')
    expect(skipped.message).toBe('needs the optional `purge`')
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
  it('expectOrder names the first place the rows differ, and only when there is one', () => {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]

    expect(() => expectOrder(rows, rows, 'm')).not.toThrow()
    expect(() => expectOrder([{ id: 'b' }, { id: 'a' }], [{ id: 'a' }, { id: 'b' }], 'm')).toThrow(
      new Error('m: expected 2 rows in order, got 2, the first difference at 0')
    )
    expect(() => expectOrder([rows[0]!, rows[2]!, rows[1]!], rows, 'm')).toThrow(
      new Error('m: expected 3 rows in order, got 3, the first difference at 1')
    )
    expect(() => expectOrder([rows[0]!], rows.slice(0, 2), 'm')).toThrow(
      new Error('m: expected 2 rows in order, got 1')
    )
  })

  it('shows a value whole up to 60 characters and cut with its length beyond', () => {
    const sent = (userAgent: string): AuthEventRecord => ({ userAgent }) as AuthEventRecord
    const failure = (userAgent: string): unknown => {
      try {
        expectSameRecord(sent(''), sent(userAgent), ['userAgent'])
      } catch (error) {
        return error instanceof Error ? error.message : error
      }
      return undefined
    }

    expect(failure('u'.repeat(58))).toBe(`userAgent came back as "", stored as "${'u'.repeat(58)}"`)
    expect(failure('u'.repeat(59))).toBe(
      `userAgent came back as "", stored as ${`"${'u'.repeat(59)}"`.slice(0, 60)}... (61 characters)`
    )
  })

  it('asks the cursor of an endless read for exactly 200 pages', async () => {
    const { repository } = createInMemoryAuthEventStore()
    let calls = 0
    const endless = {
      ...repository,
      list: async () => {
        calls += 1
        return { items: [], nextCursor: 'again' }
      }
    }

    await expect(makeAuthEventKit({ repository: endless }, false).pages({})).rejects.toThrow()
    expect(calls).toBe(200)
  })

  describe('the day and the spot a kit draws', () => {
    afterEach(() => jest.restoreAllMocks())

    it('starts the earliest day on 1 January 2001 and the latest on 28 December 2019', () => {
      const { repository } = createInMemoryAuthEventStore()
      const first = jest.spyOn(Math, 'random').mockReturnValue(0)
      const earliest = makeAuthEventKit({ repository }, false)
      first.mockReturnValue(0.999999)
      const latest = makeAuthEventKit({ repository }, false)

      expect(earliest.window.from).toBe(new Date(Date.UTC(2001, 0, 1)).toISOString())
      expect(latest.window.from).toBe(new Date(Date.UTC(2019, 11, 28)).toISOString())
      expect(latest.window.to).toBe(new Date(Date.UTC(2019, 11, 29)).toISOString())
    })

    it('puts the spot on a whole second of the day, ten milliseconds wide', () => {
      const { repository } = createInMemoryAuthEventStore()
      const random = jest.spyOn(Math, 'random').mockReturnValue(0)
      const kit = makeAuthEventKit({ repository }, false)
      const start = Date.UTC(2001, 0, 1)

      const first = kit.spot()
      random.mockReturnValue(0.999999)
      const last = kit.spot()

      expect(first.at).toBe(1000)
      expect(last.at).toBe(86_398_000)
      expect(first.window).toEqual({
        from: new Date(start + 1000).toISOString(),
        to: new Date(start + 1010).toISOString()
      })
    })
  })
})
