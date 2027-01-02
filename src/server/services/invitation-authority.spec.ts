/**
 * @fileoverview `holdsRequiredRole` judges a role that a caller read from the repository, so it checks the runtime first: a key
 * planted on `Object.prototype` must refuse the judgement instead of letting the hierarchy lookup read it.
 *
 * @layer Test
 */

import { holdsRequiredRole } from './invitation-authority'
import { resolveOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'

const OPTIONS = resolveOptions({
  jwt: { secret: 'authority-spec-secret-of-at-least-thirty-two-characters' },
  roles: { hierarchy: { admin: ['user'], user: [] } },
  invitations: { requiredRole: 'user' },
  rateLimit: { clientIpSource: 'peer' }
} as BymaxAuthModuleOptions)

describe('holdsRequiredRole', () => {
  // Scenario: nothing is planted. Expected: the role is judged by the hierarchy. Why: the control for the row below, which must
  // refuse because of the root and not because of the role.
  it('judges the role by the hierarchy while the root is standard', () => {
    expect(holdsRequiredRole(OPTIONS, 'admin')).toBe(true)
    expect(holdsRequiredRole(OPTIONS, 'guest')).toBe(false)
  })

  // Scenario: a key is planted on `Object.prototype` before the call. Expected: the library's own refusal, not an answer.
  // Why: the lookup reads through the prototype chain, so an answer given over a planted root is one the host did not configure.
  it('refuses to judge while a key is planted on Object.prototype', () => {
    Object.defineProperty(Object.prototype, 'plantedForAuthority', {
      value: 'planted',
      configurable: true,
      writable: true,
      enumerable: false
    })
    try {
      expect(() => holdsRequiredRole(OPTIONS, 'admin')).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            error: expect.objectContaining({ code: AUTH_ERROR_CODES.INTERNAL })
          })
        })
      )
    } finally {
      delete (Object.prototype as Record<string, unknown>).plantedForAuthority
    }
  })
})
