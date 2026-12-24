/**
 * @fileoverview An option that holds `undefined` or `null` is unset, and an unset option means its
 * default, never "no bound": `{ sessions: { defaultMaxSessions: undefined } }`, which is what
 * `Number(process.env.X) || undefined` produces, keeps the default session cap.
 *
 * @layer Test
 */

import { runInNewContext } from 'node:vm'

import { DEFAULT_OPTIONS } from './default-options'
import { resolveOptions } from './resolved-options'
import { dropUnset } from './unset-options'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'

const SECRET = 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B'
const KEY = Buffer.alloc(32, 7).toString('base64')

/** Options with `value` at `group.key`, and whatever the group needs in order to resolve. */
function build(group: string, key: string, value: unknown): BymaxAuthModuleOptions {
  const needs: Record<string, unknown> = group === 'mfa' ? { encryptionKey: KEY, issuer: 'x' } : {}
  const jwt = group === 'jwt' ? { secret: SECRET, [key]: value } : { secret: SECRET }
  const rest = group === 'jwt' ? {} : { [group]: { ...needs, [key]: value } }
  const options: Record<string, unknown> = {
    jwt,
    roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' },
    ...rest
  }
  if (!isOptions(options)) throw new Error('the base options lost a required group')
  return options
}

/** A value read back as the type a test needs it to be, for options a typed call would refuse. */
function untyped<T>(value: unknown): T {
  return value as T
}

/** Whether the built object still carries the three groups every module configuration needs. */
function isOptions(
  value: Record<string, unknown>
): value is Record<string, unknown> & BymaxAuthModuleOptions {
  return 'jwt' in value && 'roles' in value && 'rateLimit' in value
}

/** The resolved value of `group.key`. */
function resolvedValue(options: BymaxAuthModuleOptions, group: string, key: string): unknown {
  const resolved: unknown = resolveOptions(options)
  const section: unknown = Reflect.get(Object(resolved), group)
  return Reflect.get(Object(section), key)
}

const GROUPS = [
  'jwt',
  'password',
  'sessions',
  'bruteForce',
  'passwordReset',
  'emailVerification',
  'platform',
  'emailChange',
  'invitations',
  'controllers',
  'openapi',
  'mfa'
] as const

/** Every (group, key, default) the module ships, except the keys a group cannot take unset. */
const CASES = GROUPS.flatMap((group) =>
  Object.entries(DEFAULT_OPTIONS[group] as Record<string, unknown>).map(
    ([key, fallback]) => [group, key, resolvedFallback(group, key, fallback)] as const
  )
)

/**
 * What a default resolves to. The platform access cookie is named with the `__Host-` prefix when
 * cookies are Secure and the path is `/`, which is the production default these cases resolve under.
 */
function resolvedFallback(group: string, key: string, fallback: unknown): unknown {
  if (group === 'platform' && key === 'cookies') {
    return { ...(fallback as object), accessTokenName: '__Host-platform_access_token' }
  }
  return fallback
}

describe('an unset option means its default', () => {
  // Scenario: every defaulted option of every group held as an own key with `undefined`. Expected:
  // the default, as if the key were absent.
  it.each(CASES)('%s.%s: an explicit undefined resolves to the default', (group, key, fallback) => {
    expect(resolvedValue(build(group, key, undefined), group, key)).toEqual(fallback)
  })

  // Scenario: the same with `null`. Expected: the same, because null reads as unset everywhere.
  it.each(CASES)('%s.%s: null resolves to the default', (group, key, fallback) => {
    expect(resolvedValue(build(group, key, null), group, key)).toEqual(fallback)
  })

  // Scenario: the two caps an unset value must not remove. Expected: the cap is the default, not absent.
  it('keeps the session cap and the absolute lifetime when they are set to undefined', () => {
    const sessions = resolveOptions(build('sessions', 'defaultMaxSessions', undefined))
    const lifetime = resolveOptions(build('jwt', 'absoluteSessionLifetimeDays', undefined))

    expect(sessions.sessions.defaultMaxSessions).toBe(5)
    expect(lifetime.jwt.absoluteSessionLifetimeDays).toBe(30)
  })

  // Scenario: a value read from an environment variable the way hosts do. Expected: an unset variable
  // gives the default and a set one is used.
  it('treats Number(env) || undefined as unset when the variable is absent', () => {
    const fromEnv = (raw: string | undefined): number | undefined => Number(raw) || undefined

    const absent = resolveOptions(build('sessions', 'defaultMaxSessions', fromEnv(undefined)))
    const present = resolveOptions(build('sessions', 'defaultMaxSessions', fromEnv('7')))

    expect(absent.sessions.defaultMaxSessions).toBe(5)
    expect(present.sessions.defaultMaxSessions).toBe(7)
  })

  // Scenario: the workspace settings and the top-level status cache TTL held as null or undefined.
  // Expected: each reads as unset and resolves to its default.
  it.each([undefined, null])(
    'resolves the workspace settings and the status cache from %s',
    (unset) => {
      const options = {
        ...build('sessions', 'enabled', undefined),
        userStatusCacheTtlSeconds: unset,
        workspaces: {
          enabled: true,
          roles: { hierarchy: { owner: ['editor'], editor: [] }, ownerRole: 'owner' },
          maxWorkspacesPerUser: unset,
          invitationTtlSeconds: unset,
          maxPendingInvitationsPerWorkspace: unset,
          membershipCacheTtlSeconds: unset,
          deletionGraceDays: unset,
          maxExportRows: unset,
          accessDeniedEvents: { max: unset, windowSeconds: unset }
        }
      }
      if (!isOptions(options)) throw new Error('the base options lost a required group')

      const resolved = resolveOptions(options)

      expect(resolved.userStatusCacheTtlSeconds).toBe(60)
      expect(resolved.workspaces).toMatchObject({
        maxWorkspacesPerUser: 0,
        invitationTtlSeconds: 604_800,
        maxPendingInvitationsPerWorkspace: 100,
        membershipCacheTtlSeconds: 60,
        deletionGraceDays: 14,
        maxExportRows: 10_000,
        accessDeniedEvents: { max: 10, windowSeconds: 60 }
      })
    }
  )

  // Scenario: an option group that is a plain data bag of another shape: no prototype (what several
  // configuration parsers return) or made in another realm. Expected: its unset keys are dropped too,
  // so the cap is the default.
  it.each([
    [
      'no prototype',
      () => Object.assign(Object.create(null), { enabled: true, defaultMaxSessions: undefined })
    ],
    ['another realm', () => runInNewContext('({ enabled: true, defaultMaxSessions: undefined })')]
  ])('drops the unset keys of a group with %s', (_label, make) => {
    const options = { ...build('sessions', 'enabled', true), sessions: make() }
    if (!isOptions(options)) throw new Error('the base options lost a required group')

    expect(resolveOptions(options).sessions.defaultMaxSessions).toBe(5)
  })

  // Scenario: a host-defined map holding null: an OAuth provider block. Expected: refused, never
  // silently dropped, because a provider that vanishes before its fields are checked leaves OAuth
  // requests failing at runtime.
  it.each([null, undefined])('refuses an OAuth provider block that is %s', (block) => {
    const options = { ...build('sessions', 'enabled', undefined), oauth: { google: block } }
    if (!isOptions(options)) throw new Error('the base options lost a required group')

    expect(() => resolveOptions(options)).toThrow()
  })

  describe('dropUnset', () => {
    /** The options a call needs beyond the group under test. */
    const withGroup = (name: string, value: unknown): BymaxAuthModuleOptions => ({
      jwt: { secret: SECRET },
      roles: { hierarchy: {} },
      rateLimit: { enabled: false },
      ...{ [name]: value }
    })

    // Scenario: every fixed-key group, holding an unset key beside a set one. Expected: the unset key is
    // gone from each, the set key is kept: the allowlist names every group.
    it.each([
      'jwt',
      'password',
      'cookies',
      'sessions',
      'bruteForce',
      'passwordReset',
      'emailVerification',
      'platform',
      'invitations',
      'emailChange',
      'controllers',
      'rateLimit',
      'mfa',
      'apiKeys',
      'workspaces'
    ])('cleans the %s group', (name) => {
      const cleaned = dropUnset(withGroup(name, { unset: undefined, nothing: null, kept: 1 }))

      expect(Reflect.get(cleaned, name)).toEqual({ kept: 1 })
    })

    // Scenario: platform.cookies holding each of its keys unset, and set. Expected: an unset key is
    // gone and a set one is kept, for every key the group names.
    it.each([
      'accessTokenName',
      'refreshTokenName',
      'accessCookiePath',
      'refreshCookiePath',
      'mfaTempCookiePath'
    ])('drops %s from platform.cookies when it is unset and keeps it when set', (key) => {
      const unset = dropUnset(withGroup('platform', { cookies: { [key]: undefined } }))
      const nulled = dropUnset(withGroup('platform', { cookies: { [key]: null } }))
      const set = dropUnset(withGroup('platform', { cookies: { [key]: '/x' } }))

      expect(Reflect.get(unset, 'platform')).toEqual({ cookies: {} })
      expect(Reflect.get(nulled, 'platform')).toEqual({ cookies: {} })
      expect(Reflect.get(set, 'platform')).toEqual({ cookies: { [key]: '/x' } })
    })

    // Scenario: platform.cookies as a class whose five settings are getters on its prototype, each
    // returning a value other than the default. Expected: every getter is read and the five values
    // are kept exactly, so no key of the group can be dropped from the list that names them.
    it('reads the prototype getters of platform.cookies', () => {
      class Cookies {
        get accessTokenName(): string {
          return 'a_name'
        }
        get refreshTokenName(): string {
          return 'r_name'
        }
        get accessCookiePath(): string {
          return '/a-path'
        }
        get refreshCookiePath(): string {
          return '/r-path'
        }
        get mfaTempCookiePath(): string {
          return '/m-path'
        }
      }
      const cleaned = dropUnset(withGroup('platform', { cookies: new Cookies() }))

      expect(Reflect.get(cleaned, 'platform')).toEqual({
        cookies: {
          accessTokenName: 'a_name',
          refreshTokenName: 'r_name',
          accessCookiePath: '/a-path',
          refreshCookiePath: '/r-path',
          mfaTempCookiePath: '/m-path'
        }
      })
    })

    // Scenario: a group other than platform holding an object named cookies that the library does
    // not know. Expected: left exactly as the host wrote it, null entries included.
    it('leaves a cookies object inside another group as given', () => {
      const cleaned = dropUnset(
        withGroup('sessions', { cookies: { entry: null, other: undefined } })
      )

      expect(Reflect.get(cleaned, 'sessions')).toEqual({
        cookies: { entry: null, other: undefined }
      })
    })

    // Scenario: a host-defined map holding null, and a group named like none of the fixed ones.
    // Expected: left exactly as given.
    it.each(['oauth', 'roles', 'somethingElse'])('leaves the %s map as given', (name) => {
      const cleaned = dropUnset(withGroup(name, { entry: null }))

      expect(Reflect.get(cleaned, name)).toEqual({ entry: null })
    })

    // Scenario: a fixed-key group given something that cannot be a group. Expected: kept as it is, the same
    // value for a scalar, an array or a function.
    it('leaves a value that cannot be a group untouched', () => {
      const fn = (): number => 1
      const values = ['text', 7, true, ['x'], fn]

      for (const value of values) {
        expect(Reflect.get(dropUnset(withGroup('controllers', value)), 'controllers')).toBe(value)
      }
    })

    // Scenario: a group that is a class instance, with a getter on its prototype, a field that holds
    // `undefined` and one that holds `null`. Expected: read into a plain object with the getter's value
    // and the set field, and without the unset ones, so a typed configuration class is read like a literal.
    it('reads a class instance by property access, into an object with no prototype', () => {
      class Settings {
        enabled = true
        defaultMaxSessions: number | undefined = undefined
        maxSessionsResolver = null
        get ignored(): string {
          return 'unknown key, not an own property'
        }
      }
      const cleaned = dropUnset(withGroup('sessions', new Settings()))
      const group = Reflect.get(cleaned, 'sessions')

      expect(group).toEqual({ enabled: true })
      expect(Object.getPrototypeOf(group)).toBeNull()
    })

    // Scenario: a class whose getter supplies a known key. Expected: the getter's value is read.
    it('reads a known key that is a getter on the prototype', () => {
      class Settings {
        get defaultMaxSessions(): number {
          return 3
        }
      }

      expect(Reflect.get(dropUnset(withGroup('sessions', new Settings())), 'sessions')).toEqual({
        defaultMaxSessions: 3
      })
    })

    // Scenario: an own enumerable getter for a known key, whose value changes on each read. Expected: read
    // exactly once, so the value the host's getter first returns is the one that is configured.
    it('reads a known own getter once', () => {
      let reads = 0
      const sessions = {}
      Object.defineProperty(sessions, 'defaultMaxSessions', {
        enumerable: true,
        get: () => (++reads === 1 ? 2 : undefined)
      })

      const cleaned = dropUnset(withGroup('sessions', sessions))

      expect(reads).toBe(1)
      expect(Reflect.get(cleaned, 'sessions')).toEqual({ defaultMaxSessions: 2 })
    })

    // Scenario: the options themselves are a class instance, as a typed configuration class produces.
    // Expected: the same cleaning, getters included.
    it('reads options that are a class instance', () => {
      class AppOptions {
        jwt = { secret: SECRET }
        roles = { hierarchy: {} }
        rateLimit = { enabled: false }
        sessions = { enabled: true, defaultMaxSessions: undefined }
        get environment(): string {
          return 'test'
        }
      }
      const cleaned = dropUnset(untyped<BymaxAuthModuleOptions>(new AppOptions()))

      expect(Reflect.get(cleaned, 'sessions')).toEqual({ enabled: true })
      expect(Reflect.get(cleaned, 'environment')).toBe('test')
    })

    // Scenario: `workspaces` without either sub-group, with a non-object sub-group, and with both.
    // Expected: no error, and only the two named sub-groups are cleaned.
    it('cleans the workspaces sub-groups only when they are plain groups', () => {
      const absent = dropUnset(withGroup('workspaces', { enabled: true }))
      const scalar = dropUnset(withGroup('workspaces', { accessDeniedEvents: 3 }))
      const both = dropUnset(
        withGroup('workspaces', {
          accessDeniedEvents: { max: undefined, windowSeconds: 5 },
          roles: { owner: null }
        })
      )

      expect(Reflect.get(absent, 'workspaces')).toEqual({ enabled: true })
      expect(Reflect.get(scalar, 'workspaces')).toEqual({ accessDeniedEvents: 3 })
      expect(Reflect.get(both, 'workspaces')).toEqual({
        accessDeniedEvents: { windowSeconds: 5 },
        roles: { owner: null }
      })
    })

    // Scenario: `workspaces.accessDeniedEvents` as a class whose two settings are getters on its prototype.
    // Expected: both are read, as the class group case does for the other groups.
    it('reads the prototype getters of the accessDeniedEvents sub-group', () => {
      class Events {
        get max(): number {
          return 4
        }
        get windowSeconds(): number {
          return 9
        }
      }
      const cleaned = dropUnset(withGroup('workspaces', { accessDeniedEvents: new Events() }))

      expect(Reflect.get(cleaned, 'workspaces')).toEqual({
        accessDeniedEvents: { max: 4, windowSeconds: 9 }
      })
    })

    // Scenario: `workspaces.permissions` as a class whose five lists are getters on its prototype.
    // Expected: every list is read, `viewAudit` included.
    it('reads the prototype getters of the permissions sub-group', () => {
      class Permissions {
        get manageWorkspace(): string[] {
          return ['a']
        }
        get deleteWorkspace(): string[] {
          return ['b']
        }
        get manageMembers(): string[] {
          return ['c']
        }
        get viewMembers(): string[] {
          return ['d']
        }
        get viewAudit(): string[] {
          return ['e']
        }
      }
      const cleaned = dropUnset(withGroup('workspaces', { permissions: new Permissions() }))

      expect(Reflect.get(cleaned, 'workspaces')).toEqual({
        permissions: {
          manageWorkspace: ['a'],
          deleteWorkspace: ['b'],
          manageMembers: ['c'],
          viewMembers: ['d'],
          viewAudit: ['e']
        }
      })
    })

    // Scenario: a group that is not `workspaces` and holds keys named like its sub-groups. Expected: only
    // the group's own unset keys are dropped; what it holds under those names is left as given.
    it('does not look for sub-groups outside workspaces', () => {
      const cleaned = dropUnset(
        withGroup('sessions', {
          invitations: { keep: undefined },
          accessDeniedEvents: { keep: null }
        })
      )

      expect(Reflect.get(cleaned, 'sessions')).toEqual({
        invitations: { keep: undefined },
        accessDeniedEvents: { keep: null }
      })
    })
  })

  // Scenario: a typed configuration class as a group, the common Nest pattern, with a field that is
  // undefined. Expected: the default cap applies, as it does for an object literal.
  it('keeps the session cap and the absolute lifetime when their groups are class instances', () => {
    class SessionSettings {
      enabled = true
      defaultMaxSessions: number | undefined = undefined
    }
    class JwtSettings {
      secret = SECRET
      absoluteSessionLifetimeDays: number | undefined = undefined
    }
    const options = {
      ...build('sessions', 'enabled', true),
      sessions: new SessionSettings(),
      jwt: new JwtSettings()
    }
    if (!isOptions(options)) throw new Error('the base options lost a required group')

    const resolved = resolveOptions(options)

    expect(resolved.sessions.defaultMaxSessions).toBe(5)
    expect(resolved.jwt.absoluteSessionLifetimeDays).toBe(30)
  })

  /** The options a call needs beyond the group under test. */
  const optionsWith = (name: string, value: unknown): BymaxAuthModuleOptions => ({
    jwt: { secret: SECRET },
    roles: { hierarchy: {} },
    rateLimit: { enabled: false },
    ...{ [name]: value }
  })

  // Scenario: `roles` and `oauth` as typed configuration classes whose settings are getters on the
  // prototype. Expected: read through the property, so the hierarchy and the provider block take effect.
  it('reads the roles and oauth groups when they are class instances with getters', () => {
    class Roles {
      get hierarchy(): Record<string, string[]> {
        return { ADMIN: ['MEMBER'], MEMBER: [] }
      }
    }
    class OAuth {
      get google(): Record<string, string> {
        return { clientId: 'id', clientSecret: 'secret', callbackUrl: 'https://app.example/cb' }
      }
      get successRedirectUrl(): string {
        return '/done'
      }
    }
    const cleaned = dropUnset(optionsWith('roles', new Roles()))
    const oauth = dropUnset(optionsWith('oauth', new OAuth()))

    expect(Reflect.get(cleaned, 'roles')).toEqual({ hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } })
    expect(Reflect.get(oauth, 'oauth')).toEqual({
      google: { clientId: 'id', clientSecret: 'secret', callbackUrl: 'https://app.example/cb' },
      successRedirectUrl: '/done'
    })
  })

  // Scenario: a class `roles` group reaches `resolveOptions` through its getter. Expected: the resolved
  // hierarchy is the one the getter returns, not an empty group refused as missing.
  it('resolves a roles hierarchy declared through a getter', () => {
    class Roles {
      get hierarchy(): Record<string, string[]> {
        return { ADMIN: ['MEMBER'], MEMBER: [] }
      }
    }
    const options = { ...build('sessions', 'enabled', true), roles: new Roles() }
    if (!isOptions(options)) throw new Error('the base options lost a required group')

    expect(resolveOptions(options).roles.hierarchy).toEqual({ ADMIN: ['MEMBER'], MEMBER: [] })
  })

  // Scenario: the kept groups hold an own `null`, an own `undefined`, a getter that returns `null` and a
  // getter that returns `undefined`. Expected: the first three are kept as given, so the refusal by name
  // still fires; the last is absent.
  it('keeps an unset key of oauth and roles as given and omits an undefined getter', () => {
    class OAuth {
      successRedirectUrl = null
      mfaRedirectUrl = undefined
      get errorRedirectUrl(): null {
        return null
      }
      get google(): undefined {
        return undefined
      }
    }
    const oauth: unknown = Reflect.get(dropUnset(optionsWith('oauth', new OAuth())), 'oauth')

    expect(oauth).toEqual({
      successRedirectUrl: null,
      mfaRedirectUrl: undefined,
      errorRedirectUrl: null
    })
    expect(oauth).not.toHaveProperty('google')
    expect(oauth).toHaveProperty('mfaRedirectUrl')
  })

  // Scenario: `oauth.google` as a class whose settings are getters on the prototype, as an accessor
  // pair, and as a Proxy. Expected: each is read through the property into a plain object, so the
  // provider block carries its values and is not an empty object. Why: a spread copies own enumerable
  // keys only, so the block would resolve empty and the provider would never be built.
  it.each([
    [
      'a class with getters',
      (): object =>
        new (class Google {
          get clientId(): string {
            return 'id'
          }
          get clientSecret(): string {
            return 'secret'
          }
          get callbackUrl(): string {
            return 'https://app.example/cb'
          }
        })()
    ],
    [
      'an accessor pair',
      (): object =>
        Object.defineProperties(
          {},
          {
            clientId: { get: () => 'id' },
            clientSecret: { get: () => 'secret' },
            callbackUrl: { get: () => 'https://app.example/cb' }
          }
        )
    ],
    [
      'a Proxy',
      (): object =>
        new Proxy(
          {},
          {
            get: (_target, key) =>
              ({ clientId: 'id', clientSecret: 'secret', callbackUrl: 'https://app.example/cb' })[
                key as string
              ]
          }
        )
    ]
  ])('reads oauth.google given as %s into a plain object', (_case, make) => {
    const oauth: unknown = Reflect.get(dropUnset(optionsWith('oauth', { google: make() })), 'oauth')
    const google: unknown = Reflect.get(oauth as object, 'google')

    expect(Object.getPrototypeOf(google)).toBeNull()
    expect({ ...(google as object) }).toStrictEqual({
      clientId: 'id',
      clientSecret: 'secret',
      callbackUrl: 'https://app.example/cb'
    })
  })

  // Scenario: `oauth.apple` as a class whose audiences are a getter on the prototype, as an accessor pair, and as a
  // Proxy. Expected: each is read through the property into a plain object that carries the list. Why: a spread
  // copies own enumerable keys only, so the block would resolve empty and Apple would never be verified.
  it.each([
    [
      'a class with a getter',
      (): object =>
        new (class Apple {
          get audiences(): string[] {
            return ['com.example.app']
          }
        })()
    ],
    [
      'an accessor pair',
      (): object => Object.defineProperties({}, { audiences: { get: () => ['com.example.app'] } })
    ],
    [
      'a Proxy',
      (): object =>
        new Proxy(
          {},
          { get: (_target, key) => (key === 'audiences' ? ['com.example.app'] : undefined) }
        )
    ]
  ])('reads oauth.apple given as %s into a plain object', (_case, make) => {
    const oauth: unknown = Reflect.get(dropUnset(optionsWith('oauth', { apple: make() })), 'oauth')
    const apple: unknown = Reflect.get(oauth as object, 'apple')

    expect(Object.getPrototypeOf(apple)).toBeNull()
    expect({ ...(apple as object) }).toStrictEqual({ audiences: ['com.example.app'] })
  })

  // Scenario: a scope list on a class `oauth.google`. Expected: carried through, as the other keys are.
  it('carries the scope of a class oauth.google', () => {
    class Google {
      clientId = 'id'
      clientSecret = 'secret'
      callbackUrl = 'https://app.example/cb'
      get scope(): string[] {
        return ['openid']
      }
    }
    const oauth: unknown = Reflect.get(
      dropUnset(optionsWith('oauth', { google: new Google() })),
      'oauth'
    )

    expect(Reflect.get(Reflect.get(oauth as object, 'google'), 'scope')).toStrictEqual(['openid'])
  })
})
