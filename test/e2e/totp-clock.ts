/**
 * @fileoverview A frozen clock for end-to-end flows that spend TOTP steps. The verifier reads its
 * own clock when the request arrives, so a step chosen by the test from an earlier read can fall
 * out of the ±1 window, or onto a step the anti-replay marker already holds, when a 30-second
 * boundary passes between the two reads. Freezing `Date` for the flow and moving it only by whole
 * steps removes the second read: every code is made for the step the server is in, and each code
 * that must be fresh gets a step of its own.
 *
 * @layer Test
 */

import { freezeClock, restoreClock } from './setup'

/** The TOTP step length in milliseconds. */
const STEP_MS = 30_000

/** A frozen `Date`, moved only by whole TOTP steps. */
export interface TotpClock {
  /**
   * Moves the clock forward by whole steps, so the next code is for a step not yet spent.
   *
   * @param steps - How many steps to move; one by default.
   */
  advance(steps?: number): void
  /** Gives the real clock back. Idempotent. */
  restore(): void
}

/**
 * Freezes `Date` (timers stay real, see `freezeClock`) and returns the handle that moves it.
 *
 * Everything in the process that reads the date sees the same instant, token lifetimes and store
 * expiries included, so a flow moved by a few steps stays far inside every lifetime it touches.
 * The caller restores the clock when the flow ends.
 *
 * @returns The clock handle.
 */
export function pinTotpClock(): TotpClock {
  freezeClock()
  return {
    advance(steps = 1) {
      jest.setSystemTime(Date.now() + steps * STEP_MS)
    },
    restore: restoreClock
  }
}
