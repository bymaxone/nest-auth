/**
 * @fileoverview How applications of one process agree on handing a handler to another limiter: through
 * the marker or through each application's own port.
 *
 * @layer Test
 */

import {
  isMarkedExternal,
  recordMarkerDecision,
  recordMarkerMode
} from './auth-rate-limit-decision'

/** A handler function of its own, because the record is keyed by the function. */
const handler = (): (() => void) => () => undefined

describe('recordMarkerMode', () => {
  // Scenario: applications that share a handler all write the marker, or none does.
  // Expected: no disagreement, however many boot.
  it.each([true, false])(
    'agrees when every application sets writeExternalMarker to %s',
    (value) => {
      const target = handler()

      expect([recordMarkerMode(target, value), recordMarkerMode(target, value)]).toEqual([
        false,
        false
      ])
    }
  )

  // Scenario: one application writes the marker and another leaves it to its port, in either start order.
  // Expected: the second one to boot is told they disagree, so it can refuse to start.
  it.each([
    [true, false],
    [false, true]
  ])('reports a disagreement when %s is followed by %s', (first, second) => {
    const target = handler()

    expect(recordMarkerMode(target, first)).toBe(false)
    expect(recordMarkerMode(target, second)).toBe(true)
  })

  // Scenario: the settings disagreed once and a later application repeats either of them.
  // Expected: the handler stays in disagreement, so neither late arrival slips through.
  it.each([true, false])('keeps reporting after a disagreement for a later %s', (later) => {
    const target = handler()
    recordMarkerMode(target, true)
    recordMarkerMode(target, false)

    expect(recordMarkerMode(target, later)).toBe(true)
  })

  // Scenario: two handlers with opposite settings that do not share a function.
  // Expected: independent, because the marker is metadata on the function itself.
  it('does not carry a decision across handlers', () => {
    expect([recordMarkerMode(handler(), true), recordMarkerMode(handler(), false)]).toEqual([
      false,
      false
    ])
  })
})

describe('isMarkedExternal', () => {
  // Scenario: every application that declared the handler enforces its limit, or one of them does not.
  // Expected: a global limiter is told to skip the handler only in the first case.
  it('is true only while every declaring application enforces its limit', () => {
    const target = handler()
    recordMarkerDecision(target, true)
    const whileAllEnforce = isMarkedExternal(target)
    recordMarkerDecision(target, false)

    expect([whileAllEnforce, isMarkedExternal(target)]).toEqual([true, false])
  })

  // Scenario: a handler no application has declared. Expected: it is not skipped.
  it('is false for a handler nobody declared', () => {
    expect(isMarkedExternal(handler())).toBe(false)
  })
})
