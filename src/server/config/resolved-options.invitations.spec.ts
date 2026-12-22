/**
 * @fileoverview `invitations.requiredRole` is left unset by default and, when set, must name a role the hierarchy
 * declares.
 *
 * @layer Test
 */

import { resolveOptions } from './resolved-options'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'

const SECRET = 'kT3vQ8mZp1Lx9RwYb6NcHs2EdUo7GfJa5VnMiXq4tBeKy0AzWr'

/** Valid options whose invitations group is the given value. */
function withInvitations(invitations: unknown): BymaxAuthModuleOptions {
  const given: Partial<Record<keyof BymaxAuthModuleOptions, unknown>> = {
    jwt: { secret: SECRET },
    rateLimit: { clientIpSource: 'peer' },
    roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
    invitations
  }
  return given as BymaxAuthModuleOptions
}

describe('invitations.requiredRole', () => {
  // Scenario: the group is given without the option, not given at all, and holding null (read as unset, as every option is). Expected: the option
  // stays unset. Why: unset is the default and means no gate beyond the existing ones.
  it.each([[{ enabled: true }], [undefined], [{ requiredRole: null }]])(
    'stays unset when the group is %j',
    (group) => {
      expect(resolveOptions(withInvitations(group)).invitations.requiredRole).toBeUndefined()
    }
  )

  // Scenario: the option names a declared role, a child among them. Expected: it is kept.
  it.each(['ADMIN', 'MEMBER'])('keeps %s, a declared role', (role) => {
    const resolved = resolveOptions(withInvitations({ enabled: true, requiredRole: role }))

    expect(resolved.invitations.requiredRole).toBe(role)
  })

  // Scenario: a role the hierarchy does not declare, an empty string, a number and a
  // prototype name. Expected: each is refused at boot. Why: a role nobody holds would lock every
  // caller out of both routes, and a misspelling would do it silently.
  it.each([['OWNER'], [''], [5], ['toString']])('refuses %j', (value) => {
    expect(() => resolveOptions(withInvitations({ enabled: true, requiredRole: value }))).toThrow(
      'invitations.requiredRole must name a role declared in roles.hierarchy'
    )
  })
})
