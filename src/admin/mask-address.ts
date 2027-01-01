/**
 * @fileoverview Masks a client address for the administrative views.
 *
 * A copy of `src/server/utils/mask-address.ts`: the admin subpath may not import the server tree and the main entry may not
 * import the admin one. `src/server/utils/mask-address.parity.spec.ts` holds the two to the same output.
 *
 * @layer Admin
 */

const OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
const IPV4 = new RegExp(`^(${OCTET}\\.${OCTET}\\.${OCTET})\\.${OCTET}$`)
const IPV4_MAPPED = new RegExp(`^(::ffff:${OCTET}\\.${OCTET}\\.${OCTET})\\.${OCTET}$`, 'i')
const IPV4_MAPPED_HEX = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i
const IPV6 = /^[0-9a-f:]+$/i

/** What a view shows for an address that is neither an IPv4 nor an IPv6 address. */
export const UNKNOWN_ADDRESS = 'unknown'

/**
 * Replaces the last group of an address, so a view tells an administrator which network a session came
 * from and never which host: `203.0.113.7` becomes `203.0.113.x` and `2001:db8:85a3::1` becomes
 * `2001:db8:…:x`. An IPv4-mapped IPv6 address is masked as the IPv4 address it carries. A group written
 * after `::` is never shown: its written position is not its position in the address. `2001::abcd:1`
 * becomes `2001::x`.
 *
 * @param address - The address a session recorded.
 * @returns The masked address, or {@link UNKNOWN_ADDRESS} when it is not an address.
 */
export function maskAddress(address: string): string {
  const v4 = IPV4.exec(address) ?? IPV4_MAPPED.exec(address)
  if (v4?.[1] !== undefined) return `${v4[1]}.x`
  if (!address.includes(':') || !IPV6.test(address)) return UNKNOWN_ADDRESS
  const hex = IPV4_MAPPED_HEX.exec(address)
  if (hex?.[1] !== undefined && hex[2] !== undefined) {
    const high = parseInt(hex[1], 16)
    return `::ffff:${high >> 8}.${high & 0xff}.${parseInt(hex[2], 16) >> 8}.x`
  }
  const groups = address.split(':').filter((group) => group !== '')
  if (address.startsWith('::') || groups.length === 0) return '::x'
  const before = address
    .split('::', 1)
    .flatMap((head) => head.split(':'))
    .filter((group) => group !== '')
  return groups.length < 3 || before.length < 2
    ? `${groups[0]}::x`
    : `${groups.slice(0, 2).join(':')}:…:x`
}
