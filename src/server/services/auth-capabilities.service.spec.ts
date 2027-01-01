/**
 * @fileoverview Tests for AuthCapabilitiesService: what it reports for each configuration, that a
 * feature is on only when its controller is mounted, and that nothing secret or withheld reaches
 * the value.
 *
 * @layer Test
 */

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { Response } from 'express'

import { AUTH_CODE_RESEND_COOLDOWN_SECONDS } from '../../shared/constants/code-delivery'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import { resolveOptions } from '../config/resolved-options'
import type { ResolvedOptions } from '../config/resolved-options'
import type { RegisteredControllers } from '../openapi/auth-openapi-fragment'
import { AuthCapabilitiesService } from './auth-capabilities.service'

const SECRET = 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B'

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
  ...NOTHING,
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
  capabilities: true
}

const WORKSPACES = {
  enabled: true,
  roles: {
    hierarchy: { admin: ['member'], owner: ['admin', 'member'], member: [] },
    ownerRole: 'owner'
  }
}

const GOOGLE = { clientId: 'id', clientSecret: 'secret', callbackUrl: 'https://app.example/cb' }

function optionsOf(extra: Record<string, unknown> = {}): ResolvedOptions {
  return resolveOptions({
    jwt: { secret: SECRET },
    roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' },
    ...extra
  } as BymaxAuthModuleOptions)
}

function describeOf(
  options: ResolvedOptions,
  mounted: Partial<RegisteredControllers> = {}
): ReturnType<AuthCapabilitiesService['describeCapabilities']> {
  return new AuthCapabilitiesService(options, {
    ...NOTHING,
    ...mounted
  }).describeCapabilities()
}

describe('AuthCapabilitiesService', () => {
  // Scenario: a bare module with only the password-reset controller mounted. Expected: the whole
  // value, member by member. Why: a clients' screens are drawn from it, so every member is pinned
  // at the value a default deployment produces.
  it('describes a default deployment', () => {
    const { etag, ...rest } = describeOf(optionsOf(), { auth: true, passwordReset: true })

    expect(rest).toEqual({
      schemaVersion: 1,
      tokenDelivery: 'cookie',
      registration: { enabled: true, mode: 'open' },
      emailVerification: {
        enabled: true,
        required: true,
        otpLength: 6,
        otpTtlSeconds: 600,
        resendCooldownSeconds: 60
      },
      password: { minLength: 15, maxLength: 128 },
      passwordReset: {
        enabled: true,
        method: 'token',
        otpLength: null,
        ttlSeconds: 600,
        resendCooldownSeconds: 60
      },
      passwordChange: { enabled: true },
      mfa: { enabled: false, recoveryCodeCount: null },
      sessions: { enabled: false },
      emailChange: { enabled: false },
      accountDeletion: { enabled: false },
      oauth: { redirectProviders: [], idTokenProviders: [] },
      invitations: { enabled: false },
      workspaces: {
        enabled: false,
        invitations: false,
        roles: null,
        ownerRole: null,
        deletionGraceDays: null
      },
      profile: { enabled: false },
      preferences: { enabled: false },
      tenants: { registry: false },
      routePrefix: 'auth'
    })
    expect(etag).toMatch(/^[0-9a-f]{64}$/)
  })

  // Scenario: the contract's member lists against the value the service builds. Expected: the
  // same members in the same order, at the top and in every nested object. Why: the digest is
  // the hash of that JSON text, so a derived backend can reproduce it only from these lists.
  it('builds its members in the order the wire contract lists them', () => {
    const contract = JSON.parse(
      readFileSync(join(__dirname, '../../../conformance/wire-contract.json'), 'utf8')
    ) as {
      responseBodies: {
        capabilities: { members: string[]; nestedMembers: Record<string, string[]> }
      }
    }
    const { members, nestedMembers } = contract.responseBodies.capabilities
    const value: Record<string, unknown> = {
      ...describeOf(optionsOf(), { auth: true, passwordReset: true })
    }

    expect(Object.keys(value)).toEqual(members)
    for (const [member, keys] of Object.entries(nestedMembers)) {
      expect(Object.keys(value[member] as object)).toEqual(keys)
    }
    expect(Object.keys(nestedMembers)).toEqual(
      members.filter((member) => typeof value[member] === 'object')
    )
  })

  it('takes the resend cooldown from the shared constant', () => {
    const value = describeOf(optionsOf(), { auth: true, passwordReset: true })

    expect(value.emailVerification.resendCooldownSeconds).toBe(AUTH_CODE_RESEND_COOLDOWN_SECONDS)
    expect(value.passwordReset.resendCooldownSeconds).toBe(AUTH_CODE_RESEND_COOLDOWN_SECONDS)
  })

  // Scenario: two calls. Expected: one reference, frozen all the way down. Why: a caller that
  // mutates what it was handed would change what the next caller reads.
  it('returns the same frozen value on every call', () => {
    const service = new AuthCapabilitiesService(optionsOf(), EVERYTHING)
    const value = service.describeCapabilities()

    expect(service.describeCapabilities()).toBe(value)
    expect(Object.isFrozen(value)).toBe(true)
    expect(Object.isFrozen(value.registration)).toBe(true)
    expect(Object.isFrozen(value.oauth.redirectProviders)).toBe(true)
    expect(() => {
      ;(value.registration as { mode: string }).mode = 'x'
    }).toThrow(TypeError)
  })

  // Scenario: the digest. Expected: the SHA-256 of the compact JSON of every member but `etag`, in
  // the order the value lists them. Why: the wire contract states that rule for the other backend.
  it('digests the value without its own etag', () => {
    const { etag, ...rest } = describeOf(optionsOf(), EVERYTHING)

    expect(etag).toBe(createHash('sha256').update(JSON.stringify(rest)).digest('hex'))
    expect(Object.keys(rest)[0]).toBe('schemaVersion')
  })

  it('changes the digest when what it describes changes', () => {
    const base = describeOf(optionsOf(), {}).etag

    expect(describeOf(optionsOf(), { sessions: true }).etag).not.toBe(base)
    expect(
      describeOf(optionsOf({ registration: 'invitation-only', invitations: { enabled: true } }), {})
        .etag
    ).not.toBe(base)
    expect(describeOf(optionsOf(), {}).etag).toBe(base)
  })

  describe('the delivery and the sign-up', () => {
    it.each(['cookie', 'bearer', 'both'] as const)('reports tokenDelivery %s', (tokenDelivery) => {
      expect(describeOf(optionsOf({ tokenDelivery })).tokenDelivery).toBe(tokenDelivery)
    })

    it('reports the registration mode', () => {
      const options = optionsOf({ registration: 'invitation-only', invitations: { enabled: true } })

      expect(describeOf(options, { auth: true }).registration).toEqual({
        enabled: true,
        mode: 'invitation-only'
      })
    })

    // Scenario: the auth controller is not mounted, so register and verify-email answer 404.
    // Expected: both blocks report off, with no mode and no code figures. Why: a client that
    // drew a sign-up screen from `open` would send a user to a route that is not there.
    it('reports sign-up and its verification code off while the auth controller is not mounted', () => {
      const value = describeOf(optionsOf(), { auth: false })

      expect(value.registration).toEqual({ enabled: false, mode: null })
      expect(value.emailVerification).toEqual({
        enabled: false,
        required: null,
        otpLength: null,
        otpTtlSeconds: null,
        resendCooldownSeconds: null
      })
    })

    it('reports an optional email verification and its lifetime', () => {
      const options = optionsOf({ emailVerification: { required: false, otpTtlSeconds: 300 } })

      expect(describeOf(options, { auth: true }).emailVerification).toMatchObject({
        required: false,
        otpTtlSeconds: 300
      })
    })

    it('reports the password length and the route prefix', () => {
      const value = describeOf(
        optionsOf({
          password: { minLength: 9 },
          routePrefix: 'api/auth',
          cookies: { refreshCookiePath: '/api/auth' }
        })
      )

      expect(value.password).toEqual({ minLength: 9, maxLength: 128 })
      expect(value.routePrefix).toBe('api/auth')
    })
  })

  describe('the password reset', () => {
    // Scenario: the token method, then the OTP method with its own length and lifetime. Expected:
    // the length only for a code, and the lifetime of whichever the method issues.
    it('reports the token lifetime and no code length for the token method', () => {
      const options = optionsOf({
        passwordReset: { method: 'token', tokenTtlSeconds: 700, otpTtlSeconds: 111, otpLength: 8 }
      })

      expect(describeOf(options, { passwordReset: true }).passwordReset).toEqual({
        enabled: true,
        method: 'token',
        otpLength: null,
        ttlSeconds: 700,
        resendCooldownSeconds: 60
      })
    })

    it('reports the code length and lifetime for the otp method', () => {
      const options = optionsOf({
        passwordReset: { method: 'otp', tokenTtlSeconds: 700, otpTtlSeconds: 111, otpLength: 8 }
      })

      expect(describeOf(options, { passwordReset: true }).passwordReset).toEqual({
        enabled: true,
        method: 'otp',
        otpLength: 8,
        ttlSeconds: 111,
        resendCooldownSeconds: 60
      })
    })
  })

  describe('a feature is on only when its controller is mounted', () => {
    // Scenario: each controller mounted, then not, over options that configure the feature.
    // Expected: `enabled` follows the mount and never the option.
    const mfaOptions = {
      mfa: { encryptionKey: 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=', issuer: 'App' }
    }

    it.each([
      ['passwordReset', (v: ReturnType<typeof describeOf>) => v.passwordReset.enabled],
      ['passwordReset', (v: ReturnType<typeof describeOf>) => v.passwordChange.enabled],
      ['mfa', (v: ReturnType<typeof describeOf>) => v.mfa.enabled],
      ['sessions', (v: ReturnType<typeof describeOf>) => v.sessions.enabled],
      ['emailChange', (v: ReturnType<typeof describeOf>) => v.emailChange.enabled],
      ['accountDeletion', (v: ReturnType<typeof describeOf>) => v.accountDeletion.enabled],
      ['invitations', (v: ReturnType<typeof describeOf>) => v.invitations.enabled],
      ['auth', (v: ReturnType<typeof describeOf>) => v.registration.enabled],
      ['auth', (v: ReturnType<typeof describeOf>) => v.emailVerification.enabled]
    ] as const)('%s', (name, read) => {
      const options = optionsOf({ ...mfaOptions, invitations: { enabled: true } })

      expect(read(describeOf(options, { [name]: true }))).toBe(true)
      expect(read(describeOf(options, { [name]: false }))).toBe(false)
    })

    it('reports the recovery code count only while MFA is mounted and configured', () => {
      const options = optionsOf({
        mfa: { ...mfaOptions.mfa, recoveryCodeCount: 12 }
      })

      expect(describeOf(options, { mfa: true }).mfa).toEqual({
        enabled: true,
        recoveryCodeCount: 12
      })
      expect(describeOf(options, { mfa: false }).mfa).toEqual({
        enabled: false,
        recoveryCodeCount: null
      })
      expect(describeOf(optionsOf(), { mfa: true }).mfa).toEqual({
        enabled: true,
        recoveryCodeCount: null
      })
    })
  })

  describe('the workspaces', () => {
    it('lists the owner first, then the other roles in the order they were written', () => {
      const options = optionsOf({ workspaces: WORKSPACES })

      expect(
        describeOf(options, { workspaces: true, workspaceInvitations: true }).workspaces
      ).toEqual({
        enabled: true,
        invitations: true,
        roles: ['owner', 'admin', 'member'],
        ownerRole: 'owner',
        deletionGraceDays: options.workspaces?.deletionGraceDays
      })
    })

    it('reports its invitations from their own controller', () => {
      const options = optionsOf({ workspaces: WORKSPACES })

      expect(describeOf(options, { workspaces: true }).workspaces.invitations).toBe(false)
    })

    it('reports nothing when the controller is not mounted', () => {
      expect(
        describeOf(optionsOf({ workspaces: WORKSPACES }), { workspaceInvitations: true }).workspaces
      ).toEqual({
        enabled: false,
        invitations: false,
        roles: null,
        ownerRole: null,
        deletionGraceDays: null
      })
    })

    it('reports nothing when it is mounted without workspace options', () => {
      expect(describeOf(optionsOf(), { workspaces: true }).workspaces.enabled).toBe(false)
    })
  })

  describe('the OAuth providers', () => {
    const withOAuth = (oauth: NonNullable<ResolvedOptions['oauth']>): ResolvedOptions => ({
      ...optionsOf(),
      oauth
    })

    it('lists nothing when the controller is not mounted', () => {
      const options = withOAuth({
        google: { ...GOOGLE, idTokenAudiences: ['aud'] },
        apple: { audiences: ['a'] }
      })

      expect(describeOf(options, { oauth: false }).oauth).toEqual({
        redirectProviders: [],
        idTokenProviders: []
      })
    })

    it('lists nothing when it is mounted without an oauth group', () => {
      expect(describeOf(optionsOf(), { oauth: true }).oauth).toEqual({
        redirectProviders: [],
        idTokenProviders: []
      })
    })

    it('lists Google for the redirect flow when it is fully configured', () => {
      expect(describeOf(withOAuth({ google: GOOGLE }), { oauth: true }).oauth).toEqual({
        redirectProviders: ['google'],
        idTokenProviders: []
      })
    })

    it.each(['clientId', 'clientSecret', 'callbackUrl'] as const)(
      'does not list Google for the redirect flow with an empty %s',
      (field) => {
        const options = withOAuth({ google: { ...GOOGLE, [field]: '' } })

        expect(describeOf(options, { oauth: true }).oauth.redirectProviders).toEqual([])
      }
    )

    it('lists Google for ID tokens only when it has audiences and no redirect credentials', () => {
      const options = withOAuth({ google: { idTokenAudiences: ['aud'] } })

      expect(describeOf(options, { oauth: true }).oauth).toEqual({
        redirectProviders: [],
        idTokenProviders: ['google']
      })
    })

    it('does not list Google without its block', () => {
      expect(describeOf(withOAuth({ apple: { audiences: ['a'] } }), { oauth: true }).oauth).toEqual(
        { redirectProviders: [], idTokenProviders: ['apple'] }
      )
    })

    it('lists each ID-token provider that has an audience', () => {
      const both = withOAuth({
        google: { ...GOOGLE, idTokenAudiences: ['aud'] },
        apple: { audiences: ['a'] }
      })
      const neither = withOAuth({
        google: { ...GOOGLE, idTokenAudiences: [] },
        apple: { audiences: [] }
      })

      expect(describeOf(both, { oauth: true }).oauth.idTokenProviders).toEqual(['google', 'apple'])
      expect(describeOf(neither, { oauth: true }).oauth.idTokenProviders).toEqual([])
      expect(
        describeOf(withOAuth({ google: GOOGLE }), { oauth: true }).oauth.idTokenProviders
      ).toEqual([])
    })
  })

  describe('the conditional answer', () => {
    let service: AuthCapabilitiesService
    let value: ReturnType<AuthCapabilitiesService['describeCapabilities']>
    let tag: string

    beforeAll(() => {
      service = new AuthCapabilitiesService(optionsOf(), { ...NOTHING, auth: true })
      value = service.describeCapabilities()
      tag = `"${value.etag}"`
    })

    function respond(header?: string): {
      result: ReturnType<AuthCapabilitiesService['respond']>
      res: jest.Mocked<Pick<Response, 'setHeader' | 'status'>>
    } {
      const res: jest.Mocked<Pick<Response, 'setHeader' | 'status'>> = {
        setHeader: jest.fn(),
        status: jest.fn()
      }
      return { result: service.respond(header, res), res }
    }

    it('answers the value with its cache headers when the request is not conditional', () => {
      const { result, res } = respond()

      expect(result).toBe(value)
      expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'public, max-age=300')
      expect(res.setHeader).toHaveBeenCalledWith('ETag', tag)
      expect(res.status).not.toHaveBeenCalled()
    })

    it.each([
      ['the strong tag', (t: string) => t],
      ['the weak tag', (t: string) => `W/${t}`],
      ['a list holding it', (t: string) => `"x",${t}`],
      ['a list holding its weak form, with spaces', (t: string) => `"x" ,  W/${t}`],
      ['the wildcard', () => '*']
    ])('answers 304 with no body to %s, and still sends the headers', (_name, headerOf) => {
      const { result, res } = respond(headerOf(tag))

      expect(result).toBeUndefined()
      expect(res.status).toHaveBeenCalledWith(304)
      expect(res.setHeader).toHaveBeenCalledWith('ETag', tag)
      expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'public, max-age=300')
    })

    it.each([
      ['a stale tag', () => '"stale"'],
      ['a list of stale tags', () => '"a", "b"'],
      ['the tag without its quotes', (t: string) => t.slice(1, -1)],
      ['a lowercase weak marker', (t: string) => `w/${t}`],
      ['a weak marker inside the quotes', (t: string) => `"W/${t.slice(1, -1)}"`],
      ['an empty header', () => '']
    ])('answers the value to %s', (_name, headerOf) => {
      const { result, res } = respond(headerOf(tag))

      expect(result).toBe(value)
      expect(res.status).not.toHaveBeenCalled()
    })
  })
})

/**
 * Every top-level resolved option has a decision here. The type makes a new option fail to compile
 * until it is named; the test below makes it fail at run time too, for a key the type cannot see.
 */
const DECISION: Readonly<Record<keyof ResolvedOptions, 'exposed' | 'withheld'>> = {
  jwt: 'withheld',
  password: 'exposed',
  tokenDelivery: 'exposed',
  cookies: 'withheld',
  sessions: 'withheld',
  bruteForce: 'withheld',
  passwordReset: 'exposed',
  emailVerification: 'exposed',
  platform: 'withheld',
  invitations: 'withheld',
  apiKeys: 'withheld',
  events: 'withheld',
  tenants: 'exposed',
  accountDeletion: 'withheld',
  workspaces: 'exposed',
  registration: 'exposed',
  emailChange: 'withheld',
  rateLimit: 'withheld',
  controllers: 'withheld',
  blockedStatuses: 'withheld',
  redisNamespace: 'withheld',
  routePrefix: 'exposed',
  userStatusCacheTtlSeconds: 'withheld',
  openapi: 'withheld',
  environment: 'withheld',
  secureCookies: 'withheld',
  hmacKey: 'withheld',
  previousHmacKeys: 'withheld',
  mfa: 'exposed',
  roles: 'withheld',
  oauth: 'exposed',
  identifierKey: 'withheld',
  tenantIdResolver: 'withheld',
  enforceTenantBinding: 'withheld',
  isTrustedProxy: 'withheld'
}

describe('tenants.registry', () => {
  // Scenario: each mode of the tenant gate. Expected: `registry` is true when the gate looks
  // tenants up (`observe` or `enforce`) and false when it does not. Why: a client draws its tenant
  // screens from it, and the cookie and bearer sign-in paths both read the same value.
  it.each([
    ['off', false],
    ['observe', true],
    ['enforce', true]
  ] as const)('is %s -> %s', (mode, registry) => {
    expect(describeOf(optionsOf({ tenants: { mode } })).tenants).toEqual({ registry })
  })

  it('moves the etag with the value', () => {
    expect(describeOf(optionsOf({ tenants: { mode: 'off' } })).etag).not.toBe(
      describeOf(optionsOf({ tenants: { mode: 'observe' } })).etag
    )
  })
})

describe('what the value takes from the options', () => {
  it('has a decision for every option, and no decision for a name that is not one', () => {
    const resolved = optionsOf({
      oauth: { google: GOOGLE },
      mfa: { encryptionKey: 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=', issuer: 'App' },
      workspaces: WORKSPACES,
      identifierKey: 'Zt8#vB3@nM6$qL9%wE2^rY5&uI1*oP4(aS7)dF0!gH'
    })
    const keys = Reflect.ownKeys(resolved)

    expect(keys.filter((key) => !(key in DECISION))).toEqual([])
    // A decision that names no key of the resolved config is allowed only for an option that stays
    // unset here; any other name is not an option, so a misspelled or removed one fails.
    expect(Object.keys(DECISION).filter((key) => !keys.includes(key))).toEqual([
      'identifierKey',
      'tenantIdResolver',
      'enforceTenantBinding',
      'isTrustedProxy'
    ])
  })
})

// Every string a value holds, own non-enumerable ones included: the resolved options keep their
// secrets there, so `JSON.stringify` of them would not show a marker that is planted.
function stringsIn(value: unknown, depth = 0): string[] {
  if (typeof value === 'string') return [value]
  if (typeof value !== 'object' || value === null || depth > 6) return []
  return Reflect.ownKeys(value).flatMap((key) =>
    stringsIn((value as Record<string | symbol, unknown>)[key], depth + 1)
  )
}

describe('what must never reach the value', () => {
  // Scenario: a configuration in which every secret is a marker string, every withheld setting
  // carries a marker too, and every controller is mounted. Expected: no marker appears in the
  // serialized value. Why: the value is public and cached by shared caches.
  const MARKERS = {
    jwt: 'Mk7#qZ2!vB9@nX4$wL6%tR1^yH8&jD3*',
    previous: 'Pv5$kC8@mF2#xN7!bQ4%zT9^wG1&hS6*',
    identifier: 'Id3!rW6@yU9#eP2$oL5%aK8^sD1&gH4*',
    pepper: 'Pp9#tY2!cV5@bN8$mX1%qZ4^wE7&uR3*',
    oauthSecret: 'MARK-oauth-client-secret',
    oauthId: 'MARK-oauth-client-id',
    callback: 'https://mark-callback.example/cb',
    cookie: 'MARK_cookie_name',
    origin: 'https://mark-origin.example',
    header: 'x-mark-api-key',
    prefix: 'markpfx',
    audience: 'MARK-aud'
  }

  it('does not serialize any secret or withheld setting', () => {
    const options = optionsOf({
      jwt: { secret: MARKERS.jwt, previousSecrets: [MARKERS.previous] },
      identifierKey: MARKERS.identifier,
      mfa: {
        encryptionKey: 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=',
        issuer: 'MARK-issuer',
        previousEncryptionKeys: ['q83vEjRWeJz9k2LmP4xYcB7nTuH1sA6dF0gVoXiQwKY=']
      },
      apiKeys: {
        enabled: true,
        pepper: MARKERS.pepper,
        scopes: ['read'],
        header: MARKERS.header,
        prefix: MARKERS.prefix
      },
      oauth: {
        google: {
          clientId: MARKERS.oauthId,
          clientSecret: MARKERS.oauthSecret,
          callbackUrl: MARKERS.callback,
          idTokenAudiences: [MARKERS.audience]
        }
      },
      cookies: { accessTokenName: MARKERS.cookie, trustedOrigins: [MARKERS.origin] },
      workspaces: WORKSPACES,
      invitations: { enabled: true }
    })
    const text = JSON.stringify(describeOf(options, EVERYTHING))

    // A marker the options never hold proves nothing by being absent. `identifierKey` is the one
    // that is not held: it is consumed into the derived key, so it has no place to leak from.
    const held = new Set(stringsIn(options))
    expect(
      Object.keys(MARKERS).filter((name) => !held.has(MARKERS[name as keyof typeof MARKERS]))
    ).toEqual(['identifier'])
    for (const marker of Object.values(MARKERS)) expect(text).not.toContain(marker)
    expect(text).not.toContain('MARK')
    expect(text).not.toContain('AQEBAQEB')
    expect(text).not.toContain('q83vEjRW')
  })
})
