/**
 * @fileoverview The failure message of every authentication event kit assertion that one altered answer
 * of a correct store reaches, pinned: the store is sound, one answer is changed, and the case fails with
 * exactly the message the tables hold.
 *
 * Layer: unit. Goal: an assertion that cannot fail, or a message nobody reads, shows up as a row that
 * stops matching. Mocks: none; the store is the reference store behind a wrapper that alters one answer.
 *
 * @layer Test
 */

import { COUNT_ANSWERS } from './__tests__/auth-event-answer-rows-count'
import { CURSOR_ANSWERS } from './__tests__/auth-event-answer-rows-cursor'
import { READ_ANSWERS } from './__tests__/auth-event-answer-rows-read'
import { perturbed } from './__tests__/auth-event-probes'
import { authEventPortConformanceCases } from './auth-event-conformance'
import { createInMemoryAuthEventStore } from './in-memory-auth-event-store'

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
const INSTANT = /\d{4}-\d\d-\d\dT[\d:.]+Z/g

/** A message with the ids and instants a run draws replaced by tokens. */
const tokens = (message: string): string => message.replace(UUID, '<id>').replace(INSTANT, '<at>')

describe('an altered answer of a correct store fails the kit with its own message', () => {
  it.each(
    [...READ_ANSWERS, ...COUNT_ANSWERS, ...CURSOR_ANSWERS].map(
      (row) => [`${row.name} @${row.at.call} ${row.at.kind}`, row] as const
    )
  )('%s', async (_label, row) => {
    // Arrange
    const store = createInMemoryAuthEventStore()
    const found = authEventPortConformanceCases(perturbed(store, row.at), {
      requireAll: true
    }).find((c) => c.name === row.name)

    // Act
    const said = await found?.run().then(
      () => 'the case passed',
      (error: unknown) => (error instanceof Error ? tokens(error.message) : String(error))
    )

    // Assert
    expect(said).toBe(row.message)
  })

  it('accepts a cursor of exactly 1,024 characters', async () => {
    // Arrange
    const store = createInMemoryAuthEventStore()
    const found = authEventPortConformanceCases(
      perturbed(store, { call: 2, kind: 'cursor:1024' }),
      {
        requireAll: true
      }
    ).find((c) => c.name === 'list.page.cursor-small')

    // Act
    const said = await found?.run().then(
      () => 'the case passed',
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    )

    // Assert
    expect(said).toBe('the case passed')
  })
})
