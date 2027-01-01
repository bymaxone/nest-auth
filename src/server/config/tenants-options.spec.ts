/**
 * @fileoverview Resolution and startup validation of the `tenants` option group.
 *
 * @layer Test
 */

import { RESERVED_TENANT_LABELS } from '../constants/reserved-tenant-labels'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import { resolveTenants } from './tenants-options'

const check = (tenants: unknown): void => {
  resolveTenants(tenants as BymaxAuthModuleOptions['tenants'])
}

describe('resolveTenants', () => {
  // Scenario: the host sets nothing. Expected: the registry is off, every bound is its default.
  it('is off by default, with the documented bounds', () => {
    expect(resolveTenants(undefined)).toStrictEqual({
      mode: 'off',
      reservedLabels: RESERVED_TENANT_LABELS,
      cacheTtlSeconds: 30,
      minDeletionDelayDays: 7
    })
  })

  // Scenario: a field set to undefined. Expected: the default stays instead of being erased.
  it('keeps the default for a field set to undefined and takes the rest as given', () => {
    const resolved = resolveTenants({ mode: 'observe', cacheTtlSeconds: undefined } as never)
    expect(resolved.mode).toBe('observe')
    expect(resolved.cacheTtlSeconds).toBe(30)
  })

  // Scenario: the bounds themselves. Expected: both ends of each range are accepted.
  it.each([
    ['cacheTtlSeconds', 0],
    ['cacheTtlSeconds', 300],
    ['minDeletionDelayDays', 0],
    ['minDeletionDelayDays', 365]
  ])('accepts %s = %p', (field, value) => {
    expect(() => check({ [field]: value })).not.toThrow()
  })

  // Scenario: values outside a bound or not whole numbers. Expected: refused naming the field,
  // whatever the mode, so a value that fails when the mode is raised fails now.
  it.each([
    ['cacheTtlSeconds', -1],
    ['cacheTtlSeconds', 301],
    ['cacheTtlSeconds', 1.5],
    ['cacheTtlSeconds', Number.NaN],
    ['cacheTtlSeconds', Number.POSITIVE_INFINITY],
    ['cacheTtlSeconds', '30'],
    ['minDeletionDelayDays', -1],
    ['minDeletionDelayDays', 366],
    ['minDeletionDelayDays', Number.NaN]
  ])('refuses %s = %p', (field, value) => {
    expect(() => check({ mode: 'off', [field]: value })).toThrow(`tenants.${field}`)
  })

  // Scenario: a mode that is not one of the three.
  it.each([['ENFORCE'], ['enforced'], [true], [1], ['']])('refuses mode %p', (mode) => {
    expect(() => check({ mode })).toThrow("tenants.mode must be 'off', 'observe' or 'enforce'")
  })

  // Scenario: `enforce` is selectable. Expected: the resolved options carry it.
  it('accepts enforce', () => {
    expect(resolveTenants({ mode: 'enforce' }).mode).toBe('enforce')
  })

  // Scenario: the host adds labels. Expected: the built-in ones come first, then the host's, each once.
  it('adds the host labels after the built-in ones and keeps each once', () => {
    const { reservedLabels } = resolveTenants({ reservedLabels: ['shop', 'www', 'shop'] })
    expect(reservedLabels).toStrictEqual([...RESERVED_TENANT_LABELS, 'shop'])
  })

  // Scenario: a one-character label, the shortest a host label can be. Expected: accepted.
  it.each([['a'], ['9'], ['a-b'], ['a'.repeat(63)]])('accepts the label %s', (label) => {
    expect(resolveTenants({ reservedLabels: [label] }).reservedLabels).toContain(label)
  })

  // Scenario: the resolved list is handed around. Expected: nobody can edit the built-in names.
  it('freezes the resolved list', () => {
    expect(Object.isFrozen(resolveTenants({ reservedLabels: ['shop'] }).reservedLabels)).toBe(true)
    expect(Object.isFrozen(resolveTenants(undefined).reservedLabels)).toBe(true)
  })

  // Scenario: labels that are not lower-case DNS labels. Expected: refused with the index.
  it.each([
    [['UPPER']],
    [['a b']],
    [['-lead']],
    [['trail-']],
    [['']],
    [['a'.repeat(64)]],
    [['dot.ted']],
    [[42]],
    [['ok', 'Bad']]
  ])('refuses the reserved labels %p', (labels) => {
    expect(() => check({ reservedLabels: labels })).toThrow(/tenants\.reservedLabels\[\d\]/)
  })

  // Scenario: reservedLabels is not a list.
  it.each([['shop'], [{}], [42]])('refuses reservedLabels %p that is not an array', (labels) => {
    expect(() => check({ reservedLabels: labels })).toThrow(
      'tenants.reservedLabels must be an array'
    )
  })

  // Scenario: a label of 63 characters. Expected: accepted, the DNS limit.
  it('accepts a label of 63 characters', () => {
    expect(() => check({ reservedLabels: ['a'.repeat(63)] })).not.toThrow()
  })
})
