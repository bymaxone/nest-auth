/**
 * Tests for `accountKey`: what makes two signed-in users the same account.
 */

import { accountKey } from '../accountKey'
import { MOCK_USER } from './_testHelpers'

describe('accountKey', () => {
  it('is null when signed out', () => {
    expect(accountKey(null)).toBeNull()
  })

  it('differs for the same user id in another tenant', () => {
    expect(accountKey({ ...MOCK_USER, tenantId: 'tenant-a' })).not.toBe(
      accountKey({ ...MOCK_USER, tenantId: 'tenant-b' })
    )
  })

  it('differs for another user id in the same tenant', () => {
    expect(accountKey({ ...MOCK_USER, id: 'u-1' })).not.toBe(
      accountKey({ ...MOCK_USER, id: 'u-2' })
    )
  })

  it('keeps the boundary when a field holds the delimiter', () => {
    expect(accountKey({ ...MOCK_USER, id: 'a,b', tenantId: 'c' })).not.toBe(
      accountKey({ ...MOCK_USER, id: 'a', tenantId: 'b,c' })
    )
  })
})
