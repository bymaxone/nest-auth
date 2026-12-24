/**
 * @fileoverview Each wrong registry of the write and list rules must make its case fail, with the message
 * that names the rule, while a correct registry fails none.
 *
 * @layer Testing
 */

import { limitEnforcing, wrongDomainCase, wrongLimits } from './__tests__/tenant-wrong-limits'
import { wrongLists } from './__tests__/tenant-wrong-lists'
import { failuresOf, sound, type WrongStore } from './__tests__/tenant-wrong-store-tools'
import { wrongWrites } from './__tests__/tenant-wrong-writes'

describe('a correct registry fails no case of the write and list rules', () => {
  it('passes every case', async () => {
    expect(await failuresOf(sound())).toEqual({})
  })

  it('passes every case when it also refuses every value over a documented limit', async () => {
    expect(await failuresOf(limitEnforcing())).toEqual({})
  })
})

describe.each([
  ['write', wrongWrites],
  ['list', wrongLists],
  ['limit', wrongLimits],
  ['domain-case', wrongDomainCase]
] as const)('a wrong registry of the %s rules', (_kind, stores: readonly WrongStore[]) => {
  it.each(stores.map((store) => [store.name, store] as const))('%s', async (_name, store) => {
    const failed = await failuresOf(store.make())
    const hit = store.cases.map((name) => failed[name]).filter((text) => text !== undefined)
    expect(hit.length).toBeGreaterThan(0)
    expect(hit.some((text) => store.message.test(text))).toBe(true)
  })
})
