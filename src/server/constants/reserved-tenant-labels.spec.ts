import { RESERVED_TENANT_LABELS } from './reserved-tenant-labels'

describe('RESERVED_TENANT_LABELS', () => {
  it('holds lowercase, unique, host-safe labels', () => {
    expect(new Set(RESERVED_TENANT_LABELS).size).toBe(RESERVED_TENANT_LABELS.length)
    for (const label of RESERVED_TENANT_LABELS) expect(label).toMatch(/^[a-z][a-z0-9-]*$/)
  })

  it('reserves the names a platform serves itself', () => {
    expect(RESERVED_TENANT_LABELS).toEqual(expect.arrayContaining(['www', 'api', 'admin', 'auth']))
  })

  it('is frozen', () => {
    expect(Object.isFrozen(RESERVED_TENANT_LABELS)).toBe(true)
  })
})
