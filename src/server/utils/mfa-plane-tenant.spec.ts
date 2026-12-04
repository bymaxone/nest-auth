/**
 * @fileoverview Tests for the MFA plane-tenant rule, asserted on the helpers themselves rather
 * than through the services that call them, so each half is pinned where it is defined.
 */

import { assertDashboardTenant, assertPlaneTenant } from './mfa-plane-tenant'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'

const PLANE_TENANT_DETAIL = [
  {
    field: 'tenantId',
    message:
      'tenantId must be a non-empty value on the dashboard plane and absent on the platform plane'
  }
]

/** Runs `assert` and returns the error body it refused with, failing the test if it returned. */
function refusalOf(assert: () => void): { code: string; message: string; details: unknown } {
  let thrown: unknown
  try {
    assert()
  } catch (e) {
    thrown = e
  }
  expect(thrown).toBeInstanceOf(AuthException)
  return (
    (thrown as AuthException).getResponse() as {
      error: { code: string; message: string; details: unknown }
    }
  ).error
}

describe('assertDashboardTenant', () => {
  // Scenario: a non-empty tenant. Expected: no refusal.
  it('should accept a non-empty tenant', () => {
    expect(() => assertDashboardTenant('tenant-1')).not.toThrow()
  })

  // Scenario: a missing or blank tenant. Expected: VALIDATION naming the field, since a blank
  // tenant would build a keyspace distinct from every real tenant's.
  it.each([
    ['missing', undefined],
    ['blank', '']
  ])('should refuse a %s tenant', (_label, tenantId) => {
    expect(refusalOf(() => assertDashboardTenant(tenantId))).toEqual({
      code: AUTH_ERROR_CODES.VALIDATION,
      message: 'Validation failed',
      details: PLANE_TENANT_DETAIL
    })
  })
})

describe('assertPlaneTenant', () => {
  // Scenario: each plane with the tenant shape it requires. Expected: no refusal.
  it.each([
    ['a dashboard call with a tenant', 'dashboard' as const, 'tenant-1'],
    ['a platform call without one', 'platform' as const, undefined]
  ])('should accept %s', (_label, context, tenantId) => {
    expect(() => assertPlaneTenant(context, tenantId)).not.toThrow()
  })

  // Scenario: a call on the wrong plane for its tenant: a dashboard call with no tenant or a blank
  // one, and a platform call with any tenant, blank included. Expected: the same VALIDATION from
  // this helper itself, not left to a later check in the caller.
  it.each([
    ['a dashboard call without a tenant', 'dashboard' as const, undefined],
    ['a dashboard call with a blank tenant', 'dashboard' as const, ''],
    ['a platform call with a tenant', 'platform' as const, 'tenant-1'],
    ['a platform call with a blank tenant', 'platform' as const, '']
  ])('should refuse %s', (_label, context, tenantId) => {
    expect(refusalOf(() => assertPlaneTenant(context, tenantId))).toEqual({
      code: AUTH_ERROR_CODES.VALIDATION,
      message: 'Validation failed',
      details: PLANE_TENANT_DETAIL
    })
  })
})
