/**
 * @fileoverview Pins what the cases of the event kit append and read, through a store that records
 * every call: the fields a case gives its records, the instants it places them at and the arguments
 * of its reads. An arrangement a case could lose without a store noticing fails here.
 *
 * @layer Test
 */

import { CALL_SCRIPTS } from './__tests__/auth-event-call-scripts'
import { scriptOf } from './__tests__/auth-event-call-script'
import { createInMemoryAuthEventStore } from './in-memory-auth-event-store'

describe('the calls a case makes on a store', () => {
  beforeEach(() => {
    jest.spyOn(Math, 'random').mockReturnValue(0.5)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each(Object.entries(CALL_SCRIPTS))('%s', async (name, script) => {
    expect(await scriptOf(name, createInMemoryAuthEventStore())).toEqual(script)
  })
})
