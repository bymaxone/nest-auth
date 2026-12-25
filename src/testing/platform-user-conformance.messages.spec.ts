/**
 * @fileoverview The failure message of every platform kit assertion, pinned: a store that breaks one
 * rule makes the case fail with exactly the message the tables hold, and a store that breaks none
 * the table names makes it pass.
 *
 * @layer Testing
 */

import { answerRows } from './__tests__/platform-user-answer-rows'
import { raceAnswerRows } from './__tests__/platform-user-race-answer-rows'
import { raceFaultRows } from './__tests__/platform-user-race-fault-rows'
import { faultRows, type FaultRow } from './__tests__/platform-user-fault-rows'
import { storeRows } from './__tests__/platform-user-store-rows'
import { perturbed } from './__tests__/platform-user-probes'
import type { createInMemoryPlatformUserStore } from './in-memory-platform-user-store'
import { makeStore } from './__tests__/platform-test-store'
import { platformUserPortConformanceCases } from './platform-user-conformance'
import type {
  PlatformUserPortAdapter,
  PlatformUserVocabulary
} from './platform-user-conformance.types'

const UPPER: PlatformUserVocabulary = {
  adminRole: 'SUPER_ADMIN',
  memberRole: 'SUPPORT',
  activeStatus: 'ACTIVE',
  blockedStatus: 'SUSPENDED'
}
const LOWER: PlatformUserVocabulary = {
  adminRole: 'super_admin',
  memberRole: 'support',
  activeStatus: 'active',
  blockedStatus: 'suspended'
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
const INSTANT = /\d{4}-\d\d-\d\dT[\d:.]+Z/g

/** A message with the ids and instants a run draws replaced by tokens. */
const tokens = (message: string): string => message.replace(UUID, '<id>').replace(INSTANT, '<at>')

/** An adapter over a fresh in-memory store. */
function freshAdapter(vocabulary: PlatformUserVocabulary): PlatformUserAdapterOver {
  const store = makeStore()
  return { store, adapter: { repository: store, seed: store.seed, reset: store.reset, vocabulary } }
}

interface PlatformUserAdapterOver {
  store: ReturnType<typeof createInMemoryPlatformUserStore>
  adapter: PlatformUserPortAdapter
}

/** What the named case says on an adapter: its failure message, or `'the case passed'`. */
async function outcomeOf(adapter: PlatformUserPortAdapter, name: string): Promise<string> {
  const found = platformUserPortConformanceCases(adapter, { requireAll: true }).find(
    (c) => c.name === name
  )
  return (
    (await found?.run().then(
      () => 'the case passed',
      (error: unknown) => (error instanceof Error ? tokens(error.message) : String(error))
    )) ?? 'no such case'
  )
}

describe('every platform kit assertion fails with its own message', () => {
  describe('when one answer of a correct store is altered', () => {
    it.each(
      [...answerRows, ...raceAnswerRows].map(
        (row) => [`${row.name} @${row.at.call} ${row.at.kind}`, row] as const
      )
    )('%s', async (_label, row) => {
      // Arrange
      const { adapter } = freshAdapter(UPPER)

      // Act
      const message = await outcomeOf(perturbed(adapter, row.at), row.name)

      // Assert
      expect(message).toBe(row.message)
    })
  })

  describe('when a store breaks one rule', () => {
    const runs = [...faultRows, ...raceFaultRows, ...storeRows].flatMap((row) => [
      [`${row.name}: ${row.why}`, row, UPPER] as const,
      ...(row.lowerCase === true
        ? [[`${row.name}: ${row.why} (lower case)`, row, LOWER] as const]
        : [])
    ])
    it.each(runs)('%s', async (_label, row: FaultRow, vocabulary) => {
      // Arrange
      const { store, adapter } = freshAdapter(vocabulary)
      const broken = { ...adapter, repository: { ...store, ...row.fault(store, vocabulary) } }

      // Act
      const message = await outcomeOf(broken, row.name)

      // Assert
      if (row.message === null) expect(message).toBe('the case passed')
      else if (typeof row.message === 'string') expect(message).toBe(row.message)
      else expect(message).toMatch(row.message)
    })
  })
})
