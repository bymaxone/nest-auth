/**
 * @fileoverview Tests for `resolveAuditWindow`: the defaults, the refusals and the canonical result.
 *
 * @layer Test
 */

import { resolveAuditWindow } from './audit-window'

const NOW = Date.parse('2026-12-22T12:00:00.000Z')
const DAY = 86_400_000

describe('resolveAuditWindow', () => {
  it('should default to the thirty days before now', () => {
    expect(resolveAuditWindow({}, NOW)).toEqual({
      from: new Date(NOW - 30 * DAY).toISOString(),
      to: '2026-12-22T12:00:00.000Z'
    })
  })

  it('should return canonical instants for any offset or fraction', () => {
    expect(
      resolveAuditWindow(
        { from: '2026-12-22T13:00:00+02:00', to: '2026-12-22T12:00:00.0000Z' },
        NOW
      )
    ).toEqual({ from: '2026-12-22T11:00:00.000Z', to: '2026-12-22T12:00:00.000Z' })
  })

  it('should accept exactly ninety days', () => {
    const from = new Date(NOW - 90 * DAY).toISOString()

    expect(resolveAuditWindow({ from }, NOW)).toEqual({ from, to: '2026-12-22T12:00:00.000Z' })
  })

  it.each([
    ['an end that is not an instant', { to: 'garbage' }, 'to', 'to must be an ISO-8601 instant'],
    [
      'a start that is not an instant',
      { from: 'garbage' },
      'from',
      'from must be an ISO-8601 instant'
    ],
    [
      'a day the month lacks',
      { to: '2026-02-30T00:00:00Z' },
      'to',
      'to must be an ISO-8601 instant'
    ],
    [
      'text around an instant',
      { to: '2026-01-01 (jane@example.com)' },
      'to',
      'to must be an ISO-8601 instant'
    ],
    [
      'a default start before the earliest date',
      { to: '-271821-04-20T00:00:00.000Z' },
      'from',
      'from must be an ISO-8601 instant'
    ],
    [
      'a start that is not before the end',
      { from: '2026-12-22T12:00:00Z' },
      'from',
      'from must be before to'
    ],
    [
      'a window over ninety days',
      { from: new Date(NOW - 90 * DAY - 1).toISOString() },
      'from',
      'the window must not be wider than 90 days'
    ]
  ])('should refuse %s', (_name, query, field, message) => {
    expect(resolveAuditWindow(query, NOW)).toEqual({ field, message })
  })
})
