/**
 * @fileoverview Tests for the capability contributor: the names it emits, what each one reads, which
 * are public, that it does not depend on the capabilities route, and that nothing but names and
 * flags reaches a contribution.
 *
 * @layer Test
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { resolveOptions } from '../config/resolved-options'
import type { ResolvedOptions } from '../config/resolved-options'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import type { RegisteredControllers } from '../openapi/auth-openapi-fragment'
import { AuthCapabilityContributor } from './auth-capability.contributor'
import { CAPABILITY_CONTRACT_VERSION, CAPABILITY_CONTRIBUTOR_METADATA } from './capability-contract'
import { BYMAX_AUTH_CAPABILITIES } from './capability-names'
import type { BymaxAuthCapabilityName } from './capability-names'

const SECRET = 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B'
/** The key group `apiKeys.enabled` needs; its pepper must differ from the signing secret. */
const API_KEYS = {
  enabled: true,
  pepper: 'Zt8#vB3@nM6$qL9%wE2^rY5&uI1*oP4(aS7)dF0!gH',
  scopes: ['read']
}
const GOOGLE = {
  clientId: 'id',
  clientSecret: 'oauth-secret',
  callbackUrl: 'https://app.example/cb'
}
const WORKSPACES = {
  enabled: true,
  roles: { hierarchy: { owner: ['member'], member: [] }, ownerRole: 'owner' }
}

const NOTHING: RegisteredControllers = {
  auth: true,
  passwordReset: false,
  mfa: false,
  sessions: false,
  platform: false,
  platformMfa: false,
  invitations: false,
  emailChange: false,
  oauth: false,
  workspaces: false,
  workspaceInvitations: false,
  workspaceAudit: false,
  accountDeletion: false,
  profile: false,
  capabilities: false,
  tenantProbe: false
}

const EVERYTHING: RegisteredControllers = {
  auth: true,
  passwordReset: true,
  mfa: true,
  sessions: true,
  platform: true,
  platformMfa: true,
  invitations: true,
  emailChange: true,
  oauth: true,
  workspaces: true,
  workspaceInvitations: true,
  workspaceAudit: true,
  accountDeletion: true,
  profile: true,
  capabilities: true,
  tenantProbe: true
}

/** The public names, written out so a rule that turns public or hidden fails here. */
const PUBLIC: readonly BymaxAuthCapabilityName[] = [
  'auth.registration',
  'auth.passwordReset',
  'auth.oauth',
  'auth.invitations',
  'auth.emailChange',
  'auth.accountDeletion',
  'auth.profile',
  'auth.workspaces',
  'auth.workspaces.invitations'
]

/** Resolved options, with the groups a deployment would switch on. */
function optionsOf(extra: Record<string, unknown> = {}): ResolvedOptions {
  return resolveOptions({
    jwt: { secret: SECRET },
    roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' },
    ...extra
  } as BymaxAuthModuleOptions)
}

/** What the contributor reports, by name. */
function reportOf(
  options: ResolvedOptions,
  mounted: RegisteredControllers
): Record<string, boolean> {
  const { capabilities } = new AuthCapabilityContributor(options, mounted).contributeCapabilities()
  return Object.fromEntries(capabilities.map((entry) => [entry.name, entry.isEnabled]))
}

describe('AuthCapabilityContributor', () => {
  // Scenario: any deployment. Expected: one entry per name of the tuple, in its order, and no other.
  it('emits exactly the names of the tuple, in order', () => {
    const { capabilities } = new AuthCapabilityContributor(
      optionsOf(),
      NOTHING
    ).contributeCapabilities()

    expect(capabilities.map((entry) => entry.name)).toEqual([...BYMAX_AUTH_CAPABILITIES])
  })

  // Scenario: the contract's own fields. Expected: its revision, this package's name and the
  // version of package.json, which the build writes into the bundle.
  it('carries the contract revision, the package name and the package version', () => {
    const manifest = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8')) as {
      version: string
    }

    const contribution = new AuthCapabilityContributor(
      optionsOf(),
      NOTHING
    ).contributeCapabilities()

    expect(contribution).toMatchObject({
      contractVersion: CAPABILITY_CONTRACT_VERSION,
      package: '@bymax-one/nest-auth',
      version: manifest.version
    })
  })

  // Scenario: the marker the core scans for. Expected: the tuple itself, so a name outside it
  // cannot be contributed.
  it('is marked with the tuple of names it may contribute', () => {
    expect(Reflect.getMetadata(CAPABILITY_CONTRIBUTOR_METADATA, AuthCapabilityContributor)).toBe(
      BYMAX_AUTH_CAPABILITIES
    )
  })

  // Scenario: the marker key and revision the core scans for. Expected: the literal values of the
  // contract, which the e2e drift spec compares with the installed core.
  it('uses the marker key and the revision of the core contract', () => {
    expect(CAPABILITY_CONTRIBUTOR_METADATA).toBe('bymax-one:capability-contributor')
    expect(CAPABILITY_CONTRACT_VERSION).toBe(1)
  })

  // Scenario: every controller mounted and every option on. Expected: every name enabled, and the
  // public flag present on exactly the public names and absent on the others.
  it('reports every name enabled and marks exactly the public names', () => {
    const options = optionsOf({
      oauth: {
        google: GOOGLE,
        centralCallback: { enabled: true, allowedHosts: ['a.example.com'] }
      },
      workspaces: WORKSPACES,
      apiKeys: API_KEYS
    })

    const { capabilities } = new AuthCapabilityContributor(
      options,
      EVERYTHING
    ).contributeCapabilities()

    expect(capabilities.every((entry) => entry.isEnabled)).toBe(true)
    expect(capabilities.filter((entry) => entry.isPublic === true).map((e) => e.name)).toEqual(
      PUBLIC
    )
    expect(capabilities.filter((entry) => 'isPublic' in entry && entry.isPublic !== true)).toEqual(
      []
    )
  })

  // Scenario: the bare deployment, only the sign-in controller. Expected: the module is on, and
  // sign-up with it, while every other feature is reported off rather than omitted.
  it('reports a disabled feature as off, not omitted', () => {
    expect(reportOf(optionsOf({ emailVerification: { required: false } }), NOTHING)).toEqual({
      auth: true,
      'auth.registration': true,
      'auth.passwordReset': false,
      'auth.oauth': false,
      'auth.oauth.centralCallback': false,
      'auth.invitations': false,
      'auth.emailChange': false,
      'auth.accountDeletion': false,
      'auth.profile': false,
      'auth.workspaces': false,
      'auth.workspaces.invitations': false,
      'auth.mfa': false,
      'auth.sessions': false,
      'auth.platform': false,
      'auth.apiKeys': false,
      'auth.rateLimit': true,
      'auth.emailVerification': false
    })
  })

  // Scenario: one controller at a time. Expected: only the name that reads it turns on.
  it.each<[string, keyof RegisteredControllers, BymaxAuthCapabilityName]>([
    ['password reset', 'passwordReset', 'auth.passwordReset'],
    ['a second factor', 'mfa', 'auth.mfa'],
    ['sessions', 'sessions', 'auth.sessions'],
    ['platform administrators', 'platform', 'auth.platform'],
    ['invitations', 'invitations', 'auth.invitations'],
    ['an address change', 'emailChange', 'auth.emailChange'],
    ['account deletion', 'accountDeletion', 'auth.accountDeletion'],
    ['profile', 'profile', 'auth.profile']
  ])('turns on only its own name when the %s controller is mounted', (_feature, flag, name) => {
    const before = reportOf(optionsOf(), NOTHING)
    const after = reportOf(optionsOf(), { ...NOTHING, [flag]: true })

    expect(Object.keys(after).filter((key) => after[key] !== before[key])).toEqual([name])
    expect(after[name]).toBe(true)
  })

  // Scenario: the capabilities route is off or on. Expected: the answer is the same, because the
  // contribution does not depend on the route.
  it.each([false, true])('does not read the capabilities route (mounted: %s)', (route) => {
    const options = optionsOf({ workspaces: WORKSPACES })
    const mounted = { ...EVERYTHING, capabilities: route }

    expect(reportOf(options, mounted)).toEqual(reportOf(options, EVERYTHING))
  })

  // Scenario: sign-up off. Expected: sign-up and the verification code are off with it, since the
  // verification option alone does not mount a route.
  it('reports sign-up and the verification code off when the auth controller is not mounted', () => {
    const report = reportOf(optionsOf(), { ...NOTHING, auth: false })

    expect(report['auth.registration']).toBe(false)
    expect(report['auth.emailVerification']).toBe(false)
  })

  // Scenario: the verification option is on or off with the controller mounted. Expected: it follows.
  it.each([true, false])('follows emailVerification.required (%s)', (required) => {
    const report = reportOf(optionsOf({ emailVerification: { required } }), NOTHING)

    expect(report['auth.emailVerification']).toBe(required)
  })

  // Scenario: the options switches. Expected: apiKeys and rateLimit follow the resolved options.
  it('reads apiKeys and rateLimit from the resolved options', () => {
    const off = reportOf(optionsOf({ rateLimit: { enabled: false } }), NOTHING)
    const on = reportOf(
      optionsOf({
        apiKeys: API_KEYS
      }),
      NOTHING
    )

    expect(off['auth.rateLimit']).toBe(false)
    expect(off['auth.apiKeys']).toBe(false)
    expect(on['auth.apiKeys']).toBe(true)
    expect(on['auth.rateLimit']).toBe(true)
  })

  // Scenario: the workspace controller is mounted, the workspace options are not there, or the
  // workspace invitation controller is off. Expected: each name needs what it reads.
  it('needs the workspace options for workspaces, and its own controller for their invitations', () => {
    const withoutOptions = reportOf(optionsOf(), {
      ...NOTHING,
      workspaces: true,
      workspaceInvitations: true
    })
    const withoutInvitations = reportOf(optionsOf({ workspaces: WORKSPACES }), {
      ...NOTHING,
      workspaces: true
    })
    const both = reportOf(optionsOf({ workspaces: WORKSPACES }), {
      ...NOTHING,
      workspaces: true,
      workspaceInvitations: true
    })

    expect(withoutOptions['auth.workspaces']).toBe(false)
    expect(withoutOptions['auth.workspaces.invitations']).toBe(false)
    expect(withoutInvitations['auth.workspaces']).toBe(true)
    expect(withoutInvitations['auth.workspaces.invitations']).toBe(false)
    expect(both['auth.workspaces.invitations']).toBe(true)
  })

  // Scenario: the central callback switched on with and without the oauth controller, and off.
  // Expected: the name is on only when the mode is on and the controller that serves it is mounted.
  it('turns the central callback on only with the mode on and the oauth controller mounted', () => {
    const on = optionsOf({
      oauth: { google: GOOGLE, centralCallback: { enabled: true, allowedHosts: ['a.example.com'] } }
    })
    const off = optionsOf({ oauth: { google: GOOGLE, centralCallback: { enabled: false } } })
    const mounted = { ...NOTHING, oauth: true }

    expect(reportOf(on, mounted)['auth.oauth.centralCallback']).toBe(true)
    expect(reportOf(on, NOTHING)['auth.oauth.centralCallback']).toBe(false)
    expect(reportOf(off, mounted)['auth.oauth.centralCallback']).toBe(false)
    expect(reportOf(optionsOf(), mounted)['auth.oauth.centralCallback']).toBe(false)
  })

  // Scenario: the oauth controller with no provider able to finish a flow, then with Google. Expected:
  // the name is on only once a provider can complete one.
  it('turns oauth on only when a provider can complete a flow', () => {
    const mounted = { ...NOTHING, oauth: true }

    expect(reportOf(optionsOf({ oauth: {} }), mounted)['auth.oauth']).toBe(false)
    expect(reportOf(optionsOf({ oauth: { google: GOOGLE } }), mounted)['auth.oauth']).toBe(true)

    // Only an id-token flow, then a redirect flow beside two id-token providers: each counts once.
    expect(
      reportOf(optionsOf({ oauth: { apple: { audiences: ['aud'] } } }), mounted)['auth.oauth']
    ).toBe(true)
    expect(
      reportOf(
        optionsOf({
          oauth: {
            google: { ...GOOGLE, idTokenAudiences: ['aud'] },
            apple: { audiences: ['aud'] }
          }
        }),
        mounted
      )['auth.oauth']
    ).toBe(true)
  })

  // Scenario: a read that throws. Expected: the contribution still comes back, with the name off.
  it('reports a name it cannot read as off instead of throwing', () => {
    const broken = new Proxy(optionsOf(), {
      get: (target, key) => {
        if (key === 'rateLimit') throw new Error('unreadable')
        return Reflect.get(target, key) as unknown
      }
    })

    const report = reportOf(broken, NOTHING)

    expect(report['auth.rateLimit']).toBe(false)
    expect(report['auth']).toBe(true)
  })

  // Scenario: options holding secrets. Expected: no option value reaches the contribution, only the
  // package name, the version and per-name flags.
  it('carries no option value', () => {
    const options = optionsOf({ oauth: { google: GOOGLE } })

    const text = JSON.stringify(
      new AuthCapabilityContributor(options, EVERYTHING).contributeCapabilities()
    )

    for (const value of [SECRET, GOOGLE.clientSecret, GOOGLE.clientId, GOOGLE.callbackUrl]) {
      expect(text).not.toContain(value)
    }
  })

  // Scenario: the contract's bounds. Expected: at most 50 entries, each name a dotted camelCase
  // constant of at most 64 characters, all under the first segment this package owns.
  it('keeps the names inside the contract grammar', () => {
    expect(BYMAX_AUTH_CAPABILITIES.length).toBeLessThanOrEqual(50)
    for (const name of BYMAX_AUTH_CAPABILITIES) {
      expect(name).toMatch(/^[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)*$/)
      expect(name.length).toBeLessThanOrEqual(64)
      expect(name.split('.')[0]).toBe('auth')
    }
  })
})
