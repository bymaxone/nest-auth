/**
 * @fileoverview `resolveProtectedRole`: which role the admin actions guard as the last-admin role.
 *
 * @layer Test
 */

import { resolveProtectedRole } from './protected-role'

const HIERARCHY = {
  OWNER: ['ADMIN', 'MEMBER'],
  ADMIN: ['MEMBER'],
  MEMBER: []
}

describe('resolveProtectedRole', () => {
  it('takes the one role that includes every other', () => {
    expect(resolveProtectedRole(undefined, HIERARCHY)).toBe('OWNER')
  })

  it('takes the only role of a one-role hierarchy', () => {
    expect(resolveProtectedRole(undefined, { ADMIN: [] })).toBe('ADMIN')
  })

  it('takes a role the host names when it is in the hierarchy', () => {
    expect(resolveProtectedRole('ADMIN', HIERARCHY)).toBe('ADMIN')
  })

  it('refuses a named role that is not in the hierarchy, naming it', () => {
    expect(() => resolveProtectedRole('ROOT', HIERARCHY)).toThrow(/protectedRole "ROOT"/)
  })

  it('names the option the host set, in both refusals', () => {
    expect(() =>
      resolveProtectedRole('ROOT', HIERARCHY, 'roles.platformHierarchy', 'platform.protectedRole')
    ).toThrow(
      'BymaxAuthAdminModule: platform.protectedRole "ROOT" is not a role of roles.platformHierarchy.'
    )
    expect(() =>
      resolveProtectedRole(
        undefined,
        { A: [], B: [] },
        'roles.platformHierarchy',
        'platform.protectedRole'
      )
    ).toThrow(
      'BymaxAuthAdminModule: platform.protectedRole is not set and no single role of roles.platformHierarchy includes every other.'
    )
  })

  it('refuses a blank or non-string name', () => {
    expect(() => resolveProtectedRole('  ', HIERARCHY)).toThrow(/protectedRole/)
    expect(() => Reflect.apply(resolveProtectedRole, undefined, [7, HIERARCHY])).toThrow(
      /protectedRole/
    )
  })

  it('refuses to guess when two roles include every other', () => {
    const tied = { A: ['B'], B: ['A'] }
    expect(() => resolveProtectedRole(undefined, tied)).toThrow(/protectedRole/)
  })

  it('refuses to guess when no role includes every other', () => {
    const split = { A: [], B: [] }
    expect(() => resolveProtectedRole(undefined, split)).toThrow(/protectedRole/)
  })

  it('does not take a name inherited from Object.prototype', () => {
    expect(() => resolveProtectedRole('toString', HIERARCHY)).toThrow(/protectedRole/)
  })
})

describe('resolveProtectedRole with a role named like blank text', () => {
  it('refuses an empty or whitespace name even when the hierarchy holds it', () => {
    expect(() => resolveProtectedRole('', { '': [], A: [''] })).toThrow(/protectedRole/)
    expect(() => resolveProtectedRole(' ', { ' ': [], A: [' '] })).toThrow(/protectedRole/)
  })

  it('refuses a non-string name with the configuration error, not a type error', () => {
    expect(() => Reflect.apply(resolveProtectedRole, undefined, [7, HIERARCHY])).toThrow(
      /is not a role of roles.hierarchy/
    )
  })
})
