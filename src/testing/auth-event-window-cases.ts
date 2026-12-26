/**
 * @fileoverview The conformance cases for the window of a read: `from` is inclusive, `to` is exclusive,
 * and instants a millisecond apart are told apart.
 *
 * @layer Testing
 */

import { defineCase, expectRows, type AuthEventKitCase } from './auth-event-case-kit'

/** The offset of the first instant of a window case, a whole second after the start of the day. */
const BASE = 60_000

/** The window cases, in run order. */
export const windowCases: AuthEventKitCase[] = [
  defineCase('list.window.from-inclusive', async (kit) => {
    await kit.put({ at: kit.instant(BASE - 1000) })
    const atFrom = await kit.put({ at: kit.instant(BASE) })
    const after = await kit.put({ at: kit.instant(BASE + 1000) })
    expectRows(
      await kit.read({ tenantId: kit.own, from: kit.instant(BASE), to: kit.instant(BASE + 5000) }),
      [atFrom, after],
      'an event at the instant `from` is inside the window'
    )
  }),
  defineCase('list.window.to-exclusive', async (kit) => {
    const before = await kit.put({ at: kit.instant(BASE) })
    await kit.put({ at: kit.instant(BASE + 1000) })
    expectRows(
      await kit.read({
        tenantId: kit.own,
        from: kit.instant(BASE - 1000),
        to: kit.instant(BASE + 1000)
      }),
      [before],
      'an event at the instant `to` is outside the window'
    )
  }),
  defineCase('list.window.millisecond-precision', async (kit) => {
    await kit.put({ at: kit.instant(BASE) })
    const middle = await kit.put({ at: kit.instant(BASE + 1) })
    await kit.put({ at: kit.instant(BASE + 2) })
    expectRows(
      await kit.read({ tenantId: kit.own, from: kit.instant(BASE + 1), to: kit.instant(BASE + 2) }),
      [middle],
      'events a millisecond apart are told apart'
    )
  })
]
