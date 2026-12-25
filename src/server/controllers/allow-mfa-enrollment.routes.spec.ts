/**
 * @fileoverview Route-walker for `@AllowMfaEnrollment()`: the platform routes an administrator who
 * must still enrol can reach are exactly `me`, `mfa/setup` and `mfa/verify-enable`.
 *
 * Reads the decorator's own metadata off every handler of both platform controllers, so a route
 * added later without the decision, or the decorator copied onto `ws-ticket` or `disable`, fails
 * here instead of opening the console to an administrator the policy says must enrol first. It reads
 * the controller classes too: the guard honours class-level metadata, which would open every route.
 *
 * @layer Test
 */

import { ALLOW_MFA_ENROLLMENT_KEY } from '../decorators/allow-mfa-enrollment.decorator'
import { PlatformAuthController } from './platform-auth.controller'
import { PlatformMfaController } from './platform-mfa.controller'

/** Names of the handlers of `controller` that carry the decorator. */
function allowed(controller: { prototype: object }): string[] {
  const proto = controller.prototype
  return Object.getOwnPropertyNames(proto)
    .filter((name) => name !== 'constructor')
    .filter((name) => {
      const handler: unknown = Reflect.get(proto, name)
      return (
        typeof handler === 'function' &&
        Reflect.getMetadata(ALLOW_MFA_ENROLLMENT_KEY, handler) === true
      )
    })
    .sort()
}

describe('@AllowMfaEnrollment() on the platform routes', () => {
  // Scenario: the account controller. Expected: only `me` carries the decorator; ws-ticket, logout,
  // sessions and the unguarded login routes do not.
  it('is on PlatformAuthController.me and nothing else there', () => {
    expect(allowed(PlatformAuthController)).toEqual(['me'])
  })

  // Scenario: the MFA controller. Expected: setup and verifyEnable only; disable and the recovery
  // codes stay behind the enrolment rule.
  it('is on PlatformMfaController.setup and verifyEnable and nothing else there', () => {
    expect(allowed(PlatformMfaController)).toEqual(['setup', 'verifyEnable'])
  })

  // Scenario: the decorator placed on a whole controller. Expected: neither class carries the key,
  // because the guard reads class metadata too and one class-level mark would open every route.
  it.each([
    ['PlatformAuthController', PlatformAuthController],
    ['PlatformMfaController', PlatformMfaController]
  ])('is not on the %s class itself', (_name, controller) => {
    expect(Reflect.getMetadata(ALLOW_MFA_ENROLLMENT_KEY, controller)).toBeUndefined()
  })

  // Scenario: the walker itself. Expected: it sees real handlers, so an empty result cannot pass for a pass.
  it('walks the handlers it is meant to', () => {
    expect(Object.getOwnPropertyNames(PlatformAuthController.prototype)).toEqual(
      expect.arrayContaining(['me', 'wsTicket', 'login'])
    )
    expect(Object.getOwnPropertyNames(PlatformMfaController.prototype)).toEqual(
      expect.arrayContaining(['setup', 'verifyEnable', 'disable'])
    )
  })
})
