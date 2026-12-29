/**
 * @fileoverview The failure message of every scheduled-deletion kit assertion, pinned: a repository
 * that breaks one rule makes each case it fails say exactly the sentence the table holds.
 *
 * @layer Testing
 */

import { MESSAGE_ROWS } from './__tests__/user-deletion-message-rows'
import { brokenAdapter, type Flaw } from './__tests__/user-deletion-mutations'
import { runUserDeletionPortConformance } from './user-deletion-conformance'

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
const INSTANT = /\d{4}-\d\d-\d\dT[\d:.]+Z/g

/** A message with the ids and instants a run draws replaced by tokens. */
const tokens = (message: string): string => message.replace(UUID, '<id>').replace(INSTANT, '<at>')

describe('every scheduled-deletion kit assertion fails with its own message', () => {
  it.each(Object.keys(MESSAGE_ROWS) as Flaw[])('%s', async (flaw) => {
    // Arrange
    const report = await runUserDeletionPortConformance(brokenAdapter(flaw), { requireAll: true })

    // Act
    const said = Object.fromEntries(
      report.results
        .filter((r) => r.status === 'failed')
        .map((r) => [r.name, tokens(r.error ?? '')])
    )

    // Assert
    expect(said).toEqual(MESSAGE_ROWS[flaw])
  })
})
