/**
 * @fileoverview `maskAddress`: which part of an address a view keeps.
 *
 * @layer Test
 */

import { UNKNOWN_ADDRESS, maskAddress } from './mask-address'

describe('maskAddress', () => {
  // Scenario: each address family a session can record. Expected: the last group is replaced, so no host is named.
  it.each([
    ['203.0.113.7', '203.0.113.x'],
    ['::ffff:203.0.113.7', '::ffff:203.0.113.x'],
    ['2001:db8:85a3::1', '2001:db8:…:x'],
    ['fe80::1', 'fe80:1:…:x'],
    ['::', '::x']
  ])('masks %s as %s', (address, expected) => {
    expect(maskAddress(address)).toBe(expected)
  })

  // Scenario: text that is not an address. Expected: nothing of it is shown.
  it.each(['', 'unknown', 'not-an-ip', '1.2.3', '1.2.3.4.5', 'host:name', '<script>'])(
    'shows %p as unknown',
    (address) => {
      expect(maskAddress(address)).toBe(UNKNOWN_ADDRESS)
    }
  )

  // Scenario: any masked address. Expected: the host part of the input never survives.
  it('never returns the last group of an address', () => {
    expect(maskAddress('198.51.100.123')).not.toContain('123')
  })
})
