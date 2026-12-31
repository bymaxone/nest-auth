/**
 * @fileoverview `maskAddress`: which part of an address a view keeps.
 *
 * @layer Test
 */

import { UNKNOWN_ADDRESS, maskAddress } from './mask-address'

describe('maskAddress (server copy)', () => {
  // Scenario: each address family a session can record. Expected: the last group is replaced, so no host is named.
  it.each([
    ['203.0.113.7', '203.0.113.x'],
    ['::ffff:203.0.113.7', '::ffff:203.0.113.x'],
    ['2001:db8:85a3::1', '2001:db8:…:x'],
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

  // Scenario: octets of every width, an address with text around it, and a bare hex string. Expected: only a whole address is masked.
  it.each([
    ['10.20.30.40', '10.20.30.x'],
    ['1.2.3.255', '1.2.3.x'],
    ['::ffff:10.20.30.255', '::ffff:10.20.30.x'],
    ['::FFFF:1.2.3.4', '::FFFF:1.2.3.x'],
    ['256.1.1.1', UNKNOWN_ADDRESS],
    ['1.2.3.256', UNKNOWN_ADDRESS],
    ['999.999.999.999', UNKNOWN_ADDRESS],
    ['::ffff:1.2.3.300', UNKNOWN_ADDRESS],
    ['x1.2.3.4', UNKNOWN_ADDRESS],
    ['1.2.3.4x', UNKNOWN_ADDRESS],
    ['a::ffff:1.2.3.4', UNKNOWN_ADDRESS],
    ['::ffff:1.2.3.4x', UNKNOWN_ADDRESS],
    ['::1!', UNKNOWN_ADDRESS],
    ['abcd', UNKNOWN_ADDRESS]
  ])('masks %s as %s', (address, masked) => {
    expect(maskAddress(address)).toBe(masked)
  })

  // Scenario: addresses whose few explicit groups are the host itself (loopback, link-local, v4-compatible,
  // hex-written v4-mapped). Expected: no host group and no octet of the embedded v4 address survives.
  it.each([
    ['::1', '::x'],
    ['fe80::1', 'fe80::x'],
    ['2001::1', '2001::x'],
    ['::c000:201', '::x'],
    ['::ffff:cb00:7105', '::ffff:203.0.113.x'],
    ['::FFFF:CB00:7105', '::ffff:203.0.113.x'],
    ['::ffff:a:b', '::ffff:0.10.0.x']
  ])('keeps no host of %s: %s', (address, masked) => {
    expect(maskAddress(address)).toBe(masked)
  })

  // Scenario: the placeholder for a non-address. Expected: the word 'unknown'.
  it('names a non-address unknown', () => {
    expect(UNKNOWN_ADDRESS).toBe('unknown')
  })
})

describe('maskAddress (server copy) edge groups', () => {
  // Scenario: addresses that only look like a hex-written v4-mapped address, a lone colon, and exactly three groups.
  // Expected: the v4-mapped branch needs the whole address, and three groups keep two.
  it.each([
    ['::ffff:c000:201:5', '::x'],
    [':', '::x'],
    ['2001:db8:1', '2001:db8:…:x']
  ])('masks %s as %s', (address, masked) => {
    expect(maskAddress(address)).toBe(masked)
  })
})

describe('maskAddress compressed IPv6', () => {
  // Scenario: a group written after `::`. Expected: none is shown, because its written position is not its position in the address; with fewer than two groups before `::`, the output is that group and `::x`.
  it.each([
    ['2001::abcd:1', '2001::x'],
    ['2001::1:2:3', '2001::x'],
    ['2001::1:2:3:4:5:6', '2001::x'],
    ['1::ffff:c000:201', '1::x'],
    ['ABCD::1:2', 'ABCD::x'],
    ['fe80::1:2', 'fe80::x'],
    ['1::2::3', '1::x'],
    [':1::2:3', '1::x'],
    ['::abcd:1', '::x'],
    ['1::', '1::x'],
    ['2001:db8::', '2001::x'],
    ['2001:db8::abcd:1', '2001:db8:…:x'],
    ['2001:db8:85a3::1', '2001:db8:…:x'],
    ['2001:db8:85a3:1::2:3', '2001:db8:…:x'],
    ['2001:0DB8::ABCD:1', '2001:0DB8:…:x'],
    ['1:2:3:4:5:6::7', '1:2:…:x']
  ])('masks %s as %s', (address, masked) => {
    expect(maskAddress(address)).toBe(masked)
  })

  // Scenario: an address with a group after `::` and one group before it. Expected: no group written after `::` survives.
  it('shows no group written after the `::`', () => {
    expect(maskAddress('2001::abcd:1')).not.toContain('abcd')
  })
})
