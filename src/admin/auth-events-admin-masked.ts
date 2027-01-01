/**
 * @fileoverview Whether a stored address already has the masked form, so a reader keeps it as it is.
 *
 * `maskAddress` is not idempotent: masking `203.0.113.x` answers `unknown`. A store that switched from
 * `storeIp: 'full'` to `'masked'` holds both forms, so the form is read row by row.
 *
 * @layer Admin
 */

import { maskAddress } from './mask-address'

/** The forms `maskAddress` answers for an address. */
const MASKED = new RegExp(
  '^(?:' +
    '\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.x' +
    '|::ffff:\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.x' +
    '|::x' +
    '|[0-9a-f]{1,4}::x' +
    '|[0-9a-f]{1,4}:[0-9a-f]{1,4}:…:x' +
    ')$',
  'i'
)

/**
 * Whether `value` has the form `maskAddress` produces for an address.
 *
 * @param value - A stored address.
 * @returns `true` for a masked form; `false` for a full address, `unknown` or anything else.
 */
export function isMaskedAddress(value: string): boolean {
  return MASKED.test(value)
}

/**
 * The network of a stored address: a masked form as it is, a full address masked, anything else `unknown`.
 *
 * @param stored - The address the store holds.
 * @returns A masked form or `unknown`.
 */
export function networkOf(stored: string): string {
  return isMaskedAddress(stored) ? stored : maskAddress(stored)
}
