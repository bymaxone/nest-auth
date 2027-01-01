/**
 * The tenant layers of an operation's error list follow the tenant mode: nothing while the gate is
 * off or only observing without the registry resolver, the unknown-host refusal alone while it
 * observes with that resolver, and both tenant refusals once it enforces.
 */

import { errorResponses } from './operation-error-responses'
import type { ErrorSource, TenantExposure } from './operation-error-responses'

const ROW_WITHOUT: readonly ErrorSource[] = ['origin', 'dto', 'auth.invalid_credentials']
const HOST_ROW: readonly ErrorSource[] = [...ROW_WITHOUT, 'tenant', 'tenantHost']
const RECORD_ROW: readonly ErrorSource[] = [...ROW_WITHOUT, 'tenant']

const responsesOf = (row: readonly ErrorSource[], tenant: TenantExposure): unknown =>
  errorResponses(row, true, 'none', tenant)

const codesAt = (row: readonly ErrorSource[], tenant: TenantExposure, status: string): unknown =>
  (errorResponses(row, true, 'none', tenant)[status] as Record<string, unknown> | undefined)?.[
    'x-bymax-error-codes'
  ]

describe('errorResponses — the tenant layers', () => {
  const plain = errorResponses(ROW_WITHOUT, true, 'none', { mode: 'off', registry: false })

  it.each([
    ['off', { mode: 'off', registry: false }],
    ['off with the registry resolver', { mode: 'off', registry: true }],
    ['observe without the registry resolver', { mode: 'observe', registry: false }]
  ] as const)('adds nothing in %s', (_why, tenant) => {
    expect(responsesOf(HOST_ROW, tenant)).toEqual(plain)
    expect(responsesOf(RECORD_ROW, tenant)).toEqual(plain)
  })

  it('adds the unknown-host refusal to the rows that resolve the tenant from the request in observe with the registry resolver', () => {
    const tenant: TenantExposure = { mode: 'observe', registry: true }

    expect(codesAt(HOST_ROW, tenant, '404')).toEqual(['auth.tenant_not_found'])
    expect(codesAt(HOST_ROW, tenant, '403')).toEqual(['auth.untrusted_origin'])
  })

  it('adds nothing to a record-bound row in observe with the registry resolver', () => {
    expect(responsesOf(RECORD_ROW, { mode: 'observe', registry: true })).toEqual(plain)
  })

  it.each([
    ['a request-resolved row', HOST_ROW],
    ['a record-bound row', RECORD_ROW]
  ] as const)('adds both refusals to %s in enforce', (_why, row) => {
    const tenant: TenantExposure = { mode: 'enforce', registry: false }

    expect(codesAt(row, tenant, '404')).toEqual(['auth.tenant_not_found'])
    expect(codesAt(row, tenant, '403')).toEqual(['auth.tenant_suspended', 'auth.untrusted_origin'])
  })
})
