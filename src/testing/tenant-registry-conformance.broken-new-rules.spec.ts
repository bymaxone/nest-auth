/**
 * @fileoverview Each wrong registry of the write and list rules must make its case fail, with the message
 * that names the rule, while a correct registry fails none.
 *
 * @layer Testing
 */

import { limitEnforcing, wrongDomainCase, wrongLimits } from './__tests__/tenant-wrong-limits'
import {
  createOnlySound,
  deletionChecked,
  readOnlySound,
  seedAndUpdateSound,
  wrongHeldState
} from './__tests__/tenant-wrong-held-state'
import { wrongLists } from './__tests__/tenant-wrong-lists'
import { failuresOf, sound, type WrongStore } from './__tests__/tenant-wrong-store-tools'
import { wrongWrites } from './__tests__/tenant-wrong-writes'
import { wrongResidue } from './__tests__/tenant-wrong-residue'
import { lowerCaseOnly, seedNextToWrongCreate, wrongAudit } from './__tests__/tenant-wrong-audit'
import { runTenantRegistryPortConformance } from './tenant-registry-conformance'

describe('a correct registry fails no case of the write and list rules', () => {
  it('passes every case', async () => {
    expect(await failuresOf(sound())).toEqual({})
  })

  it('passes every case when it also refuses every value over a documented limit', async () => {
    expect(await failuresOf(limitEnforcing())).toEqual({})
  })

  it('passes every case when it refuses a domain that is not lower case and stores nothing', async () => {
    expect(await failuresOf(lowerCaseOnly())).toEqual({})
  })

  it('passes every case when it has no list, as the cases that need one are skipped', async () => {
    const { list: _list, countByStatus: _count, ...bare } = sound()
    const report = await runTenantRegistryPortConformance({ registry: bare })
    expect(report.failed).toBe(0)
    expect(report.skipped).toBeGreaterThan(0)
  })
})

describe.each([
  ['write', wrongWrites],
  ['list', wrongLists],
  ['limit', wrongLimits],
  ['domain-case', wrongDomainCase],
  ['audit', wrongAudit],
  ['residue', wrongResidue]
] as const)('a wrong registry of the %s rules', (_kind, stores: readonly WrongStore[]) => {
  it.each(stores.map((store) => [store.name, store] as const))('%s', async (_name, store) => {
    const failed = await failuresOf(store.make())
    const hit = store.cases.map((name) => failed[name]).filter((text) => text !== undefined)
    expect(hit.length).toBeGreaterThan(0)
    expect(hit.some((text) => store.message.test(text))).toBe(true)
  })
})

describe('an adapter whose create cuts what it stores while its seed does not', () => {
  it('fails, because the kit arranges its tenants with create when both are given', async () => {
    const report = await runTenantRegistryPortConformance(seedNextToWrongCreate(), {
      requireAll: true
    })
    expect(report.results.filter((r) => r.status === 'failed').map((r) => r.name)).toContain(
      'limits.hold-largest-values'
    )
  })
})

describe('a registry whose rows the kit arranges and compares through the port', () => {
  const failedOf = async (adapter: Parameters<typeof runTenantRegistryPortConformance>[0]) =>
    (await runTenantRegistryPortConformance(adapter)).results.filter((r) => r.status === 'failed')

  it.each([
    ['one that checks the deletion rule with a CHECK', () => ({ registry: deletionChecked() })],
    ['a read-only registry', readOnlySound],
    ['a registry with a seed and an update but no create', seedAndUpdateSound],
    ['a registry with a create and no update', createOnlySound]
  ] as const)('%s passes every case it can run', async (_name, make) => {
    expect(await failedOf(make())).toEqual([])
  })

  it('runs every case on a read-only registry that a lookup alone can answer, and skips the rest', async () => {
    const report = await runTenantRegistryPortConformance(readOnlySound())
    expect(report.results.find((r) => r.name === 'read.every-status')?.status).toBe('passed')
    expect(report.skipped).toBeGreaterThan(0)
  })

  it.each(wrongHeldState.map((store) => [store.name, store] as const))('%s', async (_n, store) => {
    const failed = await failedOf(store.make())
    const hit = failed.filter((r) => store.cases.includes(r.name))
    expect(hit.length).toBeGreaterThan(0)
    expect(hit.some((r) => store.message.test(String(r.error)))).toBe(true)
  })
})
