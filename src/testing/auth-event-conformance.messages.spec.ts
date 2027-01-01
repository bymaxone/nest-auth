/**
 * @fileoverview The failure message of every authentication event kit assertion, pinned: a store that
 * breaks one rule makes each case that notices fail with exactly the message the tables hold.
 *
 * Layer: unit. Goal: a message a reader of a failed run depends on cannot change without a test saying so.
 * Mocks: none; the stores are built from the reference store and `__tests__/broken-auth-event-store.ts`.
 *
 * @layer Test
 */

import { PAGE_MESSAGES } from './__tests__/auth-event-message-rows-page'
import { READ_MESSAGES } from './__tests__/auth-event-message-rows-read'
import { brokenAuthEventAdapter } from './__tests__/broken-auth-event-store'
import { authEventPortConformanceCases } from './auth-event-conformance'

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
const INSTANT = /\d{4}-\d\d-\d\dT[\d:.]+Z/g

/** A message with the ids and instants a run draws replaced by tokens. */
const tokens = (message: string): string => message.replace(UUID, '<id>').replace(INSTANT, '<at>')

describe('every authentication event kit assertion fails with its own message', () => {
  it.each([...READ_MESSAGES, ...PAGE_MESSAGES])(
    '$name under $defects',
    async ({ defects, name, message }) => {
      // Arrange
      const adapter = brokenAuthEventAdapter(defects)
      const found = authEventPortConformanceCases(adapter).find((c) => c.name === name)
      await adapter.reset?.()

      // Act
      const said = await found?.run().then(
        () => 'the case passed',
        (error: unknown) => (error instanceof Error ? tokens(error.message) : String(error))
      )

      // Assert
      expect(said).toBe(message)
    }
  )
})
