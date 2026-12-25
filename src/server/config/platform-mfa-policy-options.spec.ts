/**
 * @fileoverview The boot rules of `platform.mfa` and `platform.checkStatus`: the policy is one of
 * two words, it is refused where it cannot work (plane off, no `mfa` group), and the three accepted
 * shapes with the plane off still boot.
 *
 * @layer Test
 */

import { resolveOptions } from './resolved-options'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'

const SECRET = 'kT3vQ8mZp1Lx9RwYb6NcHs2EdUo7GfJa5VnMiXq4tBeKy0AzWr'
const MFA = { encryptionKey: Buffer.alloc(32, 7).toString('base64'), issuer: 'Example' }

/** Valid options with the given platform group and optional mfa group. */
function build(platform: unknown, mfa?: unknown): BymaxAuthModuleOptions {
  const given: Record<string, unknown> = {
    jwt: { secret: SECRET },
    rateLimit: { clientIpSource: 'peer' },
    roles: { hierarchy: { MEMBER: [] }, platformHierarchy: { P: [] } },
    platform
  }
  if (mfa !== undefined) given.mfa = mfa
  return Object.assign(Object.create(null), given)
}

describe('platform.mfa and platform.checkStatus at boot', () => {
  // Scenario: neither option set, or each unset (undefined, null). Expected: the defaults,
  // 'optional' and true. Why: an unset option is the documented default, never a refusal.
  it.each([
    [{ enabled: true }],
    [{ enabled: true, mfa: undefined, checkStatus: undefined }],
    [{ enabled: true, mfa: null, checkStatus: null }]
  ])('resolves the defaults for %j', (platform) => {
    const resolved = resolveOptions(build(platform))

    expect(resolved.platform.mfa).toBe('optional')
    expect(resolved.platform.checkStatus).toBe(true)
  })

  // Scenario: bad values for the policy. Expected: refused naming the option and the type received.
  it.each([[''], ['REQUIRED'], ['true'], [1], [{}]])('refuses platform.mfa %p', (value) => {
    expect(() => resolveOptions(build({ enabled: true, mfa: value }, MFA))).toThrow(
      'platform.mfa must be one of'
    )
  })

  // Scenario: bad values for the status flag. Expected: refused naming the option.
  it.each([[''], ['REQUIRED'], ['true'], [1], [{}]])('refuses platform.checkStatus %p', (value) => {
    expect(() => resolveOptions(build({ enabled: true, checkStatus: value }))).toThrow(
      'platform.checkStatus must be true or false'
    )
  })

  // Scenario: the plane off or absent, every accepted value. Expected: 'optional' and both
  // checkStatus values boot with no effect.
  it.each([
    [{ enabled: false, mfa: 'optional' }],
    [{ mfa: 'optional' }],
    [{ enabled: false, checkStatus: false }],
    [{ checkStatus: true }]
  ])('boots %j with the plane off', (platform) => {
    expect(() => resolveOptions(build(platform))).not.toThrow()
  })

  // Scenario: 'required' with the plane off or absent. Expected: refused naming both options.
  it.each([[{ enabled: false, mfa: 'required' }], [{ mfa: 'required' }]])(
    'refuses %j: nobody to hold to it',
    (platform) => {
      expect(() => resolveOptions(build(platform, MFA))).toThrow(
        "[BymaxAuthModule] platform.mfa is 'required' but platform.enabled is not true. " +
          'Set platform.enabled to true, or remove platform.mfa.'
      )
    }
  )

  // Scenario: 'required' without the mfa group, also with controllers.platform off. Expected:
  // refused naming mfa.encryptionKey and mfa.issuer. A group that is present but partial is
  // refused earlier, by the mfa check itself.
  it('refuses required without the mfa group', () => {
    const options = {
      ...build({ enabled: true, mfa: 'required' }),
      controllers: { platform: false }
    } as BymaxAuthModuleOptions

    expect(() => resolveOptions(options)).toThrow('mfa.encryptionKey and mfa.issuer')
  })

  // Scenario: 'required' without the mfa group. Expected: the whole message, both sentences.
  // Why: the second sentence is the only guidance a host gets on how to fix its configuration.
  it("refuses platform.mfa 'required' without the mfa group, with the whole message", () => {
    expect(() => resolveOptions(build({ enabled: true, mfa: 'required' }))).toThrow(
      "[BymaxAuthModule] platform.mfa is 'required' but the mfa group is not configured. " +
        "Set mfa.encryptionKey and mfa.issuer, or set platform.mfa to 'optional'."
    )
  })

  // Scenario: the plane on and no platform role hierarchy. Expected: refused with the whole message,
  // naming the option and showing an example hierarchy.
  it('refuses an enabled plane without roles.platformHierarchy, with the whole message', () => {
    const given = { ...build({ enabled: true }), roles: { hierarchy: { MEMBER: [] } } }

    expect(() => resolveOptions(given)).toThrow(
      '[BymaxAuthModule] roles.platformHierarchy is required when platform.enabled is true. ' +
        "Define the platform role hierarchy (e.g. { SUPER_ADMIN: ['SUPPORT'], SUPPORT: [] })."
    )
  })

  // Scenario: 'required' with `mfa: null`, as a host reading its configuration may pass it.
  // Expected: refused exactly like an absent group, not booted with no second factor to enrol.
  it('refuses required when the mfa group is null', () => {
    expect(() => resolveOptions(build({ enabled: true, mfa: 'required' }, null))).toThrow(
      'mfa.encryptionKey and mfa.issuer'
    )
  })

  // Scenario: 'required' with the plane on and the mfa group present. Expected: boots and resolves.
  it('boots required with the plane on and the mfa group present', () => {
    expect(resolveOptions(build({ enabled: true, mfa: 'required' }, MFA)).platform.mfa).toBe(
      'required'
    )
  })
})
