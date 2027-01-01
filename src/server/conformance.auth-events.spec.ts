/**
 * @fileoverview Pins what the wire contract declares for the authentication event log against the
 * vocabulary this library records, in both directions.
 *
 * @layer Test
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { AUTH_EVENT_VIAS, AUTH_EVENT_VOCABULARY } from './constants/auth-events'

interface AuthEventsContract {
  authEvents: {
    types: Record<string, { reasons: string[]; nullReason: string }>
    vias: string[]
  }
}

const contract = JSON.parse(
  readFileSync(join(__dirname, '../../conformance/wire-contract.json'), 'utf8')
) as AuthEventsContract

describe('authentication event log vocabulary', () => {
  // Verifies the contract lists exactly the event types the library records, in both
  // directions: a type only in the table is one a backend would refuse, and a type only in the
  // contract is one this library never writes.
  it('names exactly the event types of the library, and no others', () => {
    expect(Object.keys(contract.authEvents.types).sort()).toEqual(
      Object.keys(AUTH_EVENT_VOCABULARY).sort()
    )
  })

  // Verifies each type carries exactly the reasons the library accepts for it, in the same order.
  it.each(Object.entries(AUTH_EVENT_VOCABULARY))('pins the reasons of %s', (type, reasons) => {
    expect(contract.authEvents.types[type]?.reasons).toEqual([...reasons])
  })

  // Verifies which types only ever carry a null reason and which may carry one as well.
  it.each(Object.entries(AUTH_EVENT_VOCABULARY))(
    'says whether %s carries only a null reason',
    (type, reasons) => {
      expect(contract.authEvents.types[type]?.nullReason).toBe(
        reasons.length === 0 ? 'only' : 'allowed'
      )
    }
  )

  // Verifies the values of a record's `via` are the ones the library writes.
  it('names exactly the ways of signing in the library records', () => {
    expect(contract.authEvents.vias).toEqual([...AUTH_EVENT_VIAS])
  })
})
