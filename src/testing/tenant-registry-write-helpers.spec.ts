/**
 * @fileoverview The values and checks the create and update cases of the tenant registry kit build their
 * inputs with: each answers as the cases rely on, and each refusal says what was wrong.
 *
 * @layer Testing
 */

import { createInMemoryTenantRegistry } from './in-memory-tenant-registry'
import { makeTenantKit } from './tenant-registry-case-kit'
import { listOf, mapOf, shouted, tag } from './tenant-registry-write-helpers'

describe('tenant registry write helpers', () => {
  it('listOf answers the values it was given, in order', () => {
    expect(listOf('a', 'b')).toEqual(['a', 'b'])
    expect(listOf()).toEqual([])
  })

  it('mapOf answers a map of exactly one entry', () => {
    expect(mapOf('key', 'value')).toEqual({ key: 'value' })
  })

  it('tag answers a label no other call answers', () => {
    const kit = makeTenantKit(createInMemoryTenantRegistry().adapter, true)
    const first = tag(kit)
    expect(first).not.toBe('')
    expect(tag(kit)).not.toBe(first)
  })

  it('shouted answers the upper-case form of a text that has a lower-case letter', () => {
    expect(shouted('ab1.example')).toBe('AB1.EXAMPLE')
  })

  it('shouted refuses a text that upper case does not change', () => {
    expect(() => shouted('AB1')).toThrow(
      'a text used to test case folding must hold a lower-case letter: AB1'
    )
  })
})
