/**
 * The tenant layers of an operation's error list follow the tenant mode: nothing while the gate is
 * off or only observing without the registry resolver, the unknown-host refusal alone while it
 * observes with that resolver, and both tenant refusals once it enforces.
 */

import { resolveOptions } from '../config/resolved-options'
import type { ResolvedOptions } from '../config/resolved-options'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import { registryTenantResolver } from '../utils/registry-tenant-resolver'
import { errorResponses, tenantExposureOf } from './operation-error-responses'
import type { ErrorSource, TenantExposure } from './operation-error-responses'

const ROW_WITHOUT: readonly ErrorSource[] = ['origin', 'dto', 'auth.invalid_credentials']
const HOST_ROW: readonly ErrorSource[] = [...ROW_WITHOUT, 'tenant', 'tenantHost']
const RECORD_ROW: readonly ErrorSource[] = [...ROW_WITHOUT, 'tenant']

const BASE_OPTIONS: BymaxAuthModuleOptions = {
  jwt: { secret: 'kT3vQ8mZp1Lx9RwYb6NcHs2EdUo7GfJa5VnMiXq4tBeKy0AzWr' },
  roles: { hierarchy: { ADMIN: [] } },
  rateLimit: { enabled: true, clientIpSource: 'peer' }
}

const optionsOf = (mode: 'off' | 'observe' | 'enforce', registry: boolean): ResolvedOptions =>
  resolveOptions({
    ...BASE_OPTIONS,
    tenants: { mode },
    tenantIdResolver: registry
      ? registryTenantResolver({ baseDomain: 'app.example.com' })
      : () => 'tenant-a'
  })

const responsesOf = (row: readonly ErrorSource[], tenant: TenantExposure): unknown =>
  errorResponses(row, true, 'none', tenant)

const codesAt = (row: readonly ErrorSource[], tenant: TenantExposure, status: string): unknown =>
  (errorResponses(row, true, 'none', tenant)[status] as Record<string, unknown> | undefined)?.[
    'x-bymax-error-codes'
  ]

describe('errorResponses — the tenant layers', () => {
  const plain = errorResponses(ROW_WITHOUT, true, 'none', null)

  it.each([
    ['off', 'off', false],
    ['off with the registry resolver', 'off', true],
    ['observe without the registry resolver', 'observe', false]
  ] as const)('adds nothing in %s', (_why, mode, registry) => {
    const tenant = tenantExposureOf(optionsOf(mode, registry))

    expect(responsesOf(HOST_ROW, tenant)).toEqual(plain)
    expect(responsesOf(RECORD_ROW, tenant)).toEqual(plain)
  })

  it('adds the unknown-host refusal to the rows that resolve the tenant from the request in observe with the registry resolver', () => {
    const tenant = tenantExposureOf(optionsOf('observe', true))

    expect(codesAt(HOST_ROW, tenant, '404')).toEqual(['auth.tenant_not_found'])
    expect(codesAt(HOST_ROW, tenant, '403')).toEqual(['auth.untrusted_origin'])
  })

  it('adds nothing to a record-bound row in observe with the registry resolver', () => {
    expect(responsesOf(RECORD_ROW, tenantExposureOf(optionsOf('observe', true)))).toEqual(plain)
  })

  it.each([
    ['a request-resolved row', HOST_ROW],
    ['a record-bound row', RECORD_ROW]
  ] as const)('adds both refusals to %s in enforce', (_why, row) => {
    const tenant = tenantExposureOf(optionsOf('enforce', false))

    expect(codesAt(row, tenant, '404')).toEqual(['auth.tenant_not_found'])
    expect(codesAt(row, tenant, '403')).toEqual(['auth.tenant_suspended', 'auth.untrusted_origin'])
  })
})

describe('tenantExposureOf', () => {
  it.each([
    ['off', 'off', false, null],
    ['off with the registry resolver', 'off', true, null],
    ['observe without the registry resolver', 'observe', false, null],
    ['observe with the registry resolver', 'observe', true, 'tenantHost'],
    ['enforce without the registry resolver', 'enforce', false, 'tenant'],
    ['enforce with the registry resolver', 'enforce', true, 'tenant']
  ] as const)('is decided by the mode and the resolver in %s', (_why, mode, registry, expected) => {
    expect(tenantExposureOf(optionsOf(mode, registry))).toBe(expected)
  })
})
