import { HttpStatus } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { isRefusal } from '../utils/object-prototype-guard'
import { InvitationRoleGuard } from './invitation-role.guard'

const HIERARCHY = {
  owner: ['admin', 'member', 'viewer'],
  admin: ['member', 'viewer'],
  member: ['viewer'],
  viewer: []
}

/** A guard over resolved options that hold the hierarchy and the given required role. */
function guardRequiring(requiredRole: string | undefined): InvitationRoleGuard {
  return new InvitationRoleGuard({
    roles: { hierarchy: HIERARCHY },
    invitations: { enabled: true, tokenTtlSeconds: 60, requiredRole }
  } as never)
}

/** An HTTP context whose request carries a user of the given role, or none. */
function contextOf(role: string | undefined): never {
  return {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => ({ user: role ? { role } : undefined }) })
  } as never
}

describe('InvitationRoleGuard', () => {
  // Scenario: the option is unset. Expected: every caller passes, including one with no role at
  // all. Why: leaving it unset is the default and must keep the routes as they were.
  it.each(['viewer', 'member', undefined])('lets %s through while the option is unset', (role) => {
    expect(guardRequiring(undefined).canActivate(contextOf(role))).toBe(true)
  })

  // Scenario: the required role is `admin`, and the caller holds it or a role that includes it.
  // Expected: the request passes. Why: the same judgement RolesGuard makes over the hierarchy.
  it.each(['admin', 'owner'])('lets %s through when admin is required', (role) => {
    expect(guardRequiring('admin').canActivate(contextOf(role))).toBe(true)
  })

  // Scenario: the required role is `admin`, and the caller holds a role below it, or none.
  // Expected: auth.insufficient_role with status 403. Why: this is the gate the option exists for.
  it.each(['member', 'viewer', undefined])('refuses %s when admin is required', (role) => {
    let caught: AuthException | undefined
    try {
      guardRequiring('admin').canActivate(contextOf(role))
    } catch (error) {
      caught = error as AuthException
    }

    expect(caught).toBeInstanceOf(AuthException)
    expect(caught?.getStatus()).toBe(HttpStatus.FORBIDDEN)
    expect((caught?.getResponse() as { error: { code: string } }).error.code).toBe(
      AUTH_ERROR_CODES.INSUFFICIENT_ROLE
    )
  })

  // Scenario: the caller's role claim names a key every object answers for, with `admin` required. Expected: auth.insufficient_role
  // with status 403, not a pass and not a thrown TypeError. Why: `hasRole` reads the hierarchy through `hasOwn`, so an inherited
  // key is no role; a plain read would answer with `Object.prototype` members and break the judgement.
  it.each(['toString', '__proto__'])(
    'refuses the prototype-key role %s when admin is required',
    (role) => {
      let caught: unknown
      try {
        guardRequiring('admin').canActivate(contextOf(role))
      } catch (error) {
        caught = error
      }

      expect(caught).toBeInstanceOf(AuthException)
      expect((caught as AuthException).getStatus()).toBe(HttpStatus.FORBIDDEN)
      expect(
        ((caught as AuthException).getResponse() as { error: { code: string } }).error.code
      ).toBe(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    }
  )

  // Scenario: a key is planted on `Object.prototype`, with the option unset and with it set. Expected: the guard refuses with the
  // root refusal and does not pass the caller. Why: the judgement reads the hierarchy and the user by key, which a planted key
  // would answer for, so the guard asks nothing while the root is not standard.
  it.each([undefined, 'admin'])('refuses while the root is not standard, option %s', (required) => {
    Object.defineProperty(Object.prototype, 'plantedForTheGate', {
      value: 'planted',
      configurable: true,
      enumerable: true,
      writable: true
    })
    let caught: unknown
    try {
      guardRequiring(required).canActivate(contextOf('owner'))
    } catch (error) {
      caught = error
    } finally {
      Reflect.deleteProperty(Object.prototype, 'plantedForTheGate')
    }

    expect(isRefusal(caught)).toBe(true)
  })
})
