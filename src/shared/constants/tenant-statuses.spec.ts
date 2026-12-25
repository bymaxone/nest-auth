import { TENANT_STATUSES } from './tenant-statuses'

describe('TENANT_STATUSES', () => {
  it('lists the three lifecycle states in order', () => {
    expect([...TENANT_STATUSES]).toEqual(['active', 'suspended', 'pending_deletion'])
  })
})
