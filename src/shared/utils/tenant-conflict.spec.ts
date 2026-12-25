import { isTenantConflict, TENANT_CONFLICT_FIELDS, tenantConflict } from './tenant-conflict'

describe('tenantConflict', () => {
  it.each(TENANT_CONFLICT_FIELDS)('builds a recognisable rejection for %s', (field) => {
    const error = tenantConflict(field)
    expect(error).toBeInstanceOf(Error)
    expect(error.code).toBe('tenant_conflict')
    expect(error.field).toBe(field)
    expect(error.message).toBe(`tenant ${field} is already taken`)
    expect(isTenantConflict(error)).toBe(true)
  })

  it('recognises a host error that follows the shape without sharing the class', () => {
    const foreign = Object.assign(new Error('dup'), { code: 'tenant_conflict', field: 'domain' })
    expect(isTenantConflict(foreign)).toBe(true)
  })

  it.each([
    ['a non-error', { code: 'tenant_conflict', field: 'id' }],
    ['a string', 'tenant_conflict'],
    ['null', null],
    ['another code', Object.assign(new Error('x'), { code: 'other', field: 'id' })],
    ['an unknown field', Object.assign(new Error('x'), { code: 'tenant_conflict', field: 'name' })],
    ['no field', Object.assign(new Error('x'), { code: 'tenant_conflict' })]
  ])('rejects %s', (_label, value) => {
    expect(isTenantConflict(value)).toBe(false)
  })
})
