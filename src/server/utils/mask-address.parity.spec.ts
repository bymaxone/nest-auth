/**
 * @fileoverview The two copies of the address mask give the same answer for the same input.
 *
 * @layer Utility
 */
import { maskAddress as adminMask, UNKNOWN_ADDRESS as adminUnknown } from '../../admin/mask-address'
import { maskAddress as serverMask, UNKNOWN_ADDRESS as serverUnknown } from './mask-address'

describe('the address mask copies', () => {
  const INPUTS: readonly string[] = [
    '203.0.113.7',
    '0.0.0.0',
    '255.255.255.255',
    '256.1.1.1',
    '2001:db8:85a3::1',
    '2001::abcd:1',
    '2001::1:2:3',
    '2001::1:2:3:4:5:6',
    '1::ffff:c000:201',
    '2001:db8::',
    '1::2::3',
    ':1::2:3',
    '2001:db8:85a3:0:0:8a2e:370:7334',
    '::1',
    '::ffff:203.0.113.7',
    '::FFFF:203.0.113.7',
    '::ffff:cb00:7107',
    'fe80::1%eth0',
    '',
    'garbage',
    'not an address:::',
    '1.2.3',
    '1.2.3.4.5',
    `${'a'.repeat(5000)}:b`,
    `${'f'.repeat(300)}::1`,
    'user@example.com',
    'ab:cd:'.repeat(40)
  ]

  it.each(INPUTS)('masks %j the same way in both copies', (input) => {
    expect(serverMask(input)).toBe(adminMask(input))
  })

  it('names an unrecognised address the same way', () => {
    expect(serverUnknown).toBe(adminUnknown)
    expect(serverMask('garbage')).toBe(serverUnknown)
  })

  it('never returns the host part of an address it recognised', () => {
    expect(serverMask('203.0.113.7')).toBe('203.0.113.x')
    expect(serverMask('::ffff:203.0.113.7')).toBe('::ffff:203.0.113.x')
  })
})
