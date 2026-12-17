/**
 * @fileoverview Tests for the address-change key builders: the exact key shapes, which rust-auth
 * reproduces byte for byte.
 *
 * @layer Test
 */

import { userSubject } from './user-subject'
import { emailChangeIndexKey, emailChangeRecordKey } from './email-change-keys'
import { hmacSha256 } from '../crypto/secure-token'

const HMAC_KEY = 'k'.repeat(64)

describe('email change keys', () => {
  it('names a record by the digest of its token', () => {
    expect(emailChangeRecordKey('d1')).toBe('ec:d1')
  })

  it('names the account index by the HMAC of the tenant-scoped subject', () => {
    expect(emailChangeIndexKey('u1', 't1', HMAC_KEY)).toBe(
      `ecu:${hmacSha256(userSubject('dashboard', 'u1', 't1'), HMAC_KEY)}`
    )
  })

  it('gives two tenants that number their users alike two indexes', () => {
    expect(emailChangeIndexKey('1', 't1', HMAC_KEY)).not.toBe(
      emailChangeIndexKey('1', 't2', HMAC_KEY)
    )
  })
})
