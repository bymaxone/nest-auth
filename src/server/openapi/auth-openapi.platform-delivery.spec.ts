/**
 * @fileoverview The platform plane's OpenAPI document under both deliveries.
 *
 * Bearer is the default and must match the recorded fragment hashes below, byte for byte; cookie
 * names the two platform cookie schemes and no bearer scheme.
 */
import { createHash } from 'node:crypto'

import {
  AUTH_SECURITY_SCHEMES,
  buildAuthOpenApiFragment,
  type RegisteredControllers
} from './auth-openapi-fragment'
import { authDocumentSecurity } from './document-security'
import { OPERATION_ERRORS } from './operation-errors'
import { platformDelivery, platformSchemes } from './auth-openapi-platform'
import { resolveOptions } from '../config/resolved-options'
import type { ResolvedOptions } from '../config/resolved-options'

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

/**
 * The SHA-256 of the whole fragment (every operation, response and scheme) in the default platform
 * delivery, per dashboard delivery. A change to any operation, response or scheme changes the hash.
 */
const BEARER_FRAGMENT_SHA256 = {
  cookie: '4f594c83d6c36fbd95c47437d9f38bb73064b0366ab2a804c5418fb8372bfcf3',
  bearer: '5a396b193cc6e64aa1f8fa0daf00be13fe102fafe89074dcc37575e09b7a80ad',
  both: 'b8ab1f3c0ff3a10c02dfcb66df17b4edcefac9a5acbf36765087a7ba89560b4b'
} as const

function optionsFor(
  tokenDelivery: ResolvedOptions['tokenDelivery'],
  platform?: 'bearer' | 'cookie'
): ResolvedOptions {
  return resolveOptions({
    jwt: { secret: 'kT3vQ8mZp1Lx9RwYb6NcHs2EdUo7GfJa5VnMiXq4tBeKy0AzWr' },
    roles: { hierarchy: { ADMIN: [] }, platformHierarchy: { ADMIN: [] } },
    tokenDelivery,
    cookies: { accessTokenName: 'access_token', refreshTokenName: 'refresh_token' },
    rateLimit: { enabled: true, clientIpSource: 'peer' },
    tenants: { mode: 'off' },
    openapi: { errorBodies: 'nested' },
    ...(platform === undefined
      ? {}
      : {
          platform: {
            enabled: true,
            trustedOrigins: ['https://admin.example.com'],
            tokenDelivery: platform,
            cookies: { accessTokenName: 'platform_access', refreshTokenName: 'platform_refresh' }
          }
        })
  })
}

function security(fragment: ReturnType<typeof buildAuthOpenApiFragment>, handler: string): unknown {
  return fragment.operations[handler]?.['security']
}

describe('the platform plane in the OpenAPI document', () => {
  // Scenario: platform delivery is bearer, whether the group is absent or says so. Expected: the
  // whole document hashes to what it did before cookie delivery existed, under each dashboard mode.
  it.each([
    ['cookie', undefined],
    ['bearer', undefined],
    ['both', undefined],
    ['cookie', 'bearer'],
    ['bearer', 'bearer'],
    ['both', 'bearer']
  ] as const)(
    'is byte-identical to the recorded document (dashboard %s, platform %s)',
    (dashboard, platform) => {
      const fragment = buildAuthOpenApiFragment(optionsFor(dashboard, platform), EVERYTHING)

      const hash = createHash('sha256').update(JSON.stringify(fragment)).digest('hex')

      expect(hash).toBe(BEARER_FRAGMENT_SHA256[dashboard])
    }
  )

  describe('in cookie delivery', () => {
    let fragment: ReturnType<typeof buildAuthOpenApiFragment>
    const access = { [AUTH_SECURITY_SCHEMES.platformAccessCookie]: [] }
    const refresh = { [AUTH_SECURITY_SCHEMES.platformRefreshCookie]: [] }

    beforeAll(() => {
      fragment = buildAuthOpenApiFragment(optionsFor('bearer', 'cookie'), EVERYTHING)
    })

    // Scenario: the schemes of a cookie deployment. Expected: two apiKey cookies under the
    // configured names, and no platform bearer scheme.
    it('defines the two cookie schemes and no bearer scheme', () => {
      const schemes = fragment.components.securitySchemes

      expect(schemes[AUTH_SECURITY_SCHEMES.platformAccessCookie]).toMatchObject({
        type: 'apiKey',
        in: 'cookie',
        name: 'platform_access'
      })
      expect(schemes[AUTH_SECURITY_SCHEMES.platformRefreshCookie]).toMatchObject({
        type: 'apiKey',
        in: 'cookie',
        name: 'platform_refresh'
      })
      expect(schemes[AUTH_SECURITY_SCHEMES.platformBearer]).toBeUndefined()
    })

    // Scenario: each kind of platform operation. Expected: the access cookie, the refresh cookie
    // alone for refresh, and for logout either cookie or nothing, with no refresh body anywhere.
    it('requires the cookies the handlers read and documents no refresh body', () => {
      expect(security(fragment, 'PlatformAuthController.me')).toEqual([access])
      expect(security(fragment, 'PlatformMfaController.setup')).toEqual([access])
      expect(security(fragment, 'PlatformAuthController.refresh')).toEqual([refresh])
      expect(security(fragment, 'PlatformAuthController.logout')).toEqual([
        { ...access, ...refresh },
        refresh,
        {}
      ])
      expect(fragment.operations['PlatformAuthController.refresh']?.['requestBody']).toBeUndefined()
      expect(fragment.operations['PlatformAuthController.logout']?.['requestBody']).toBeUndefined()
    })

    // Scenario: PlatformOriginGuard answers 415 to a non-JSON body on every unsafe platform route in
    // cookie delivery, including refresh, logout and revokeSessions, whose own policy is unchecked.
    // Expected: each lists 415 auth.validation. The bearer hash above keeps the bearer document as it was.
    it.each([
      'PlatformAuthController.refresh',
      'PlatformAuthController.logout',
      'PlatformAuthController.revokeSessions',
      'PlatformAuthController.login'
    ])('lists 415 on %s', (handler) => {
      const responses = fragment.operations[handler]?.['responses'] as Record<string, unknown>

      expect(responses['415']).toMatchObject({
        description: expect.stringContaining('auth.validation')
      })
    })

    // Scenario: the dashboard routes of a deployment whose platform delivers cookies. Expected: they
    // document what they document when the platform delivers bearer: the 415 is the platform guard's.
    it('leaves every operation outside the platform plane as it is in bearer delivery', () => {
      const bearer = buildAuthOpenApiFragment(optionsFor('bearer', 'bearer'), EVERYTHING)
      const outside = Object.keys(bearer.operations).filter(
        (handler) => !handler.startsWith('Platform')
      )

      expect(outside.length).toBeGreaterThan(0)
      for (const handler of outside) {
        expect(fragment.operations[handler]).toEqual(bearer.operations[handler])
      }
    })

    // Scenario: the rule that lets the fragment add `encoding` to the platform controller alone.
    // Expected: every platform MFA row that lists `origin` already lists `encoding`, so the platform
    // MFA routes need no addition and the 415 they document is the one the guard sends.
    it.each([
      'PlatformMfaController.setup',
      'PlatformMfaController.verifyEnable',
      'PlatformMfaController.disable',
      'PlatformMfaController.regenerateRecoveryCodes'
    ])('lists encoding wherever it lists origin on %s', (handler) => {
      const row = (OPERATION_ERRORS.platformMfa as Record<string, readonly string[]>)[handler] ?? []

      expect(row.includes('origin')).toBe(true)
      expect(row).toContain('encoding')
    })

    // Scenario: the table above names every platform MFA handler. Expected: no handler is missing.
    it('names every platform MFA handler in the table above', () => {
      expect(Object.keys(OPERATION_ERRORS.platformMfa).sort()).toEqual([
        'PlatformMfaController.disable',
        'PlatformMfaController.regenerateRecoveryCodes',
        'PlatformMfaController.setup',
        'PlatformMfaController.verifyEnable'
      ])
    })

    // Scenario: a safe route never takes the encoding check. Expected: `me` lists no 415.
    it('lists no 415 on a safe route', () => {
      const responses = fragment.operations['PlatformAuthController.me']?.['responses'] as Record<
        string,
        unknown
      >

      expect(responses['415']).toBeUndefined()
    })

    // Scenario: every requirement of the document. Expected: each names a scheme the document defines.
    it('references no scheme it does not define', () => {
      const defined = new Set(Object.keys(fragment.components.securitySchemes))
      const referenced = Object.values(fragment.operations)
        .flatMap((operation) => (operation['security'] ?? []) as Record<string, unknown>[])
        .flatMap((requirement) => Object.keys(requirement))

      expect(referenced.filter((name) => !defined.has(name))).toEqual([])
    })
  })

  describe('authDocumentSecurity for the platform guard', () => {
    // Scenario: the document default a host derives for its own platform routes. Expected: it
    // follows the platform delivery and never the dashboard's.
    it.each([
      [undefined, AUTH_SECURITY_SCHEMES.platformBearer],
      ['bearer' as const, AUTH_SECURITY_SCHEMES.platformBearer],
      ['cookie' as const, AUTH_SECURITY_SCHEMES.platformAccessCookie]
    ])('derives the requirement for platform delivery %s', (platformTokenDelivery, scheme) => {
      const result = authDocumentSecurity({
        guard: 'platform',
        tokenDelivery: 'cookie',
        platformTokenDelivery
      })

      expect(result).toEqual([{ [scheme]: [] }])
    })
  })

  describe('platformDelivery and platformSchemes', () => {
    // Scenario: options built without the platform group. Expected: bearer.
    it('answers bearer for options with no platform group', () => {
      const withoutPlatform = Object.assign(Object.create(null), optionsFor('bearer'), {
        platform: undefined
      })

      expect(platformDelivery(withoutPlatform)).toBe('bearer')
    })

    // Scenario: the two cookie schemes. Expected: each says what it carries.
    it('describes each cookie scheme', () => {
      const schemes = platformSchemes(optionsFor('bearer', 'cookie'))

      expect(schemes[AUTH_SECURITY_SCHEMES.platformAccessCookie]).toMatchObject({
        description: 'Platform administrator access token, delivered as an HttpOnly cookie.'
      })
      expect(schemes[AUTH_SECURITY_SCHEMES.platformRefreshCookie]).toMatchObject({
        description:
          'Platform administrator refresh token, delivered as an HttpOnly cookie scoped to the platform routes that read it.'
      })
    })
  })
})
