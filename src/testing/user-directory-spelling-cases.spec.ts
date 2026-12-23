/**
 * @fileoverview The letter-case change the spelling cases apply to a blocked status.
 *
 * @layer Test
 */

import { respelled } from './user-directory-spelling-cases'

describe('respelled', () => {
  it('upper-cases a status that is not already upper case', () => {
    expect(respelled('banned')).toBe('BANNED')
    expect(respelled('Banned')).toBe('BANNED')
  })

  it('lower-cases a status that is already upper case', () => {
    expect(respelled('BANNED')).toBe('banned')
  })

  it('returns a status with no letters unchanged', () => {
    expect(respelled('42')).toBe('42')
  })
})
