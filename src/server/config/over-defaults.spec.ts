/**
 * Unit tests for `overDefaults`, the helper that lays host-supplied option keys over the defaults.
 *
 * Layer: Test (unit, config).
 */
import { overDefaults } from './over-defaults'

describe('overDefaults', () => {
  // Verifies every key the host set wins and every key it left out keeps its default.
  it('lays the supplied keys over the defaults', () => {
    const defaults = { a: 1, b: 2 }

    expect(overDefaults<{ a?: number; b?: number }>(defaults, { b: 5 })).toEqual({ a: 1, b: 5 })
  })

  // Verifies an absent group resolves to the defaults, in a new object the caller may not share.
  it('returns a copy of the defaults when the group is absent', () => {
    const defaults = { a: 1 }
    const resolved = overDefaults<{ a?: number }>(defaults, undefined)

    expect(resolved).toEqual({ a: 1 })
    expect(resolved).not.toBe(defaults)
  })

  // Verifies the defaults object is never written to, so one resolution cannot leak into the next.
  it('does not modify the defaults', () => {
    const defaults = { a: 1 }

    overDefaults<{ a?: number }>(defaults, { a: 9 })

    expect(defaults).toEqual({ a: 1 })
  })
})
