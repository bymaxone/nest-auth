/**
 * @fileoverview Tests for the tenant-and-address preimages the OTP records and the dashboard
 * login counters are keyed on.
 * @layer Constants
 */
import { dashboardLockoutSubject, otpRecordSubject } from './tenant-email-subjects'

describe('otpRecordSubject', () => {
  // Verifies the shape the wire contract pins: the tenant's UTF-8 byte length, the tenant, then the
  // address with nothing after it.
  it('renders the length-prefixed tenant followed by the address', () => {
    expect(otpRecordSubject('tenant-a', 'user@example.com')).toBe('8:tenant-a:user@example.com')
  })

  // Verifies the boundary holds in the construction: a tenant containing the separator and an
  // address containing it must not meet in the middle.
  it('keeps two different (tenant, address) pairs apart when the separator moves', () => {
    expect(otpRecordSubject('a', 'b:c@example.com')).not.toBe(
      otpRecordSubject('a:b', 'c@example.com')
    )
  })

  // Verifies the prefix counts UTF-8 bytes, as rust-auth does, not UTF-16 code units.
  it('counts the tenant in UTF-8 bytes', () => {
    expect(otpRecordSubject('açaí', 'u@example.com')).toBe('6:açaí:u@example.com')
  })

  // Verifies that a tenant spelled with digits and the separator cannot imitate another prefix.
  it('does not let a tenant that looks like a prefix shift the boundary', () => {
    expect(otpRecordSubject('1:a', 'b@example.com')).not.toBe(
      otpRecordSubject('1', 'a:b@example.com')
    )
  })
})

describe('dashboardLockoutSubject', () => {
  // Verifies the contract shape: the plane, then the same length-prefixed tenant and address.
  it('renders the dashboard plane before the length-prefixed tenant and the address', () => {
    expect(dashboardLockoutSubject('tenant-a', 'user@example.com')).toBe(
      'dashboard:8:tenant-a:user@example.com'
    )
  })

  // Verifies the same boundary property as the OTP subject.
  it('keeps two different (tenant, address) pairs apart when the separator moves', () => {
    expect(dashboardLockoutSubject('a', 'b:c@example.com')).not.toBe(
      dashboardLockoutSubject('a:b', 'c@example.com')
    )
  })

  // Verifies the two planes cannot meet: a tenant literally named `platform` still lands under
  // the `dashboard:` prefix, away from the platform plane's `platform:{email}`.
  it('never produces the platform lockout preimage', () => {
    expect(dashboardLockoutSubject('platform', 'a@example.com')).not.toBe('platform:a@example.com')
  })
})
