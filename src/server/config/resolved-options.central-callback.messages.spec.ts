/**
 * @fileoverview The exact words each boot refusal of `oauth.centralCallback` uses, the path shapes the redirect
 * addresses may take, and the block the services read.
 *
 * @layer Test
 */

import { resolveOptions } from './resolved-options'
import { registryTenantResolver } from '../utils/registry-tenant-resolver'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'

const GOOGLE = {
  clientId: 'id',
  clientSecret: 'secret',
  callbackUrl: 'https://auth.example.com/auth/oauth/google/callback'
}

function given(
  central: Record<string, unknown> = {},
  oauthExtra: Record<string, unknown> = {},
  top: Record<string, unknown> = {}
): BymaxAuthModuleOptions {
  return {
    jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
    roles: { hierarchy: { MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' },
    oauth: {
      google: { ...GOOGLE },
      centralCallback: { enabled: true, allowedHosts: ['*.example.com'], ...central },
      ...oauthExtra
    },
    ...top
  } as BymaxAuthModuleOptions
}

describe('oauth.centralCallback — what a refusal says', () => {
  it('names a function that is no function, and what it was', () => {
    expect(() => resolveOptions(given({ isAllowedHost: 'yes' }))).toThrow(
      new Error(
        '[BymaxAuthModule] oauth.centralCallback.isAllowedHost must be a function (received a string).'
      )
    )
  })

  it('explains the range of the handoff lifetime', () => {
    expect(() => resolveOptions(given({ handoffTtlSeconds: 5 }))).toThrow(
      new Error(
        '[BymaxAuthModule] oauth.centralCallback.handoffTtlSeconds must be a whole number between 10 and 120 ' +
          'inclusive (received 5). It is how long a handoff code can be redeemed on the originating host: the ' +
          'code is a bearer of a sign-in, so a long window is a long time to steal and use it.'
      )
    )
  })

  it.each(['successRedirectUrl', 'mfaRedirectUrl', 'errorRedirectUrl'])(
    'explains why %s must be a path',
    (key) => {
      expect(() => resolveOptions(given({}, { [key]: 'https://app.example.com/ok' }))).toThrow(
        new Error(
          `[BymaxAuthModule] oauth.${key} must be a path with a single leading '/' when ` +
            `oauth.centralCallback is enabled: the browser comes back to the host the sign-in started on, ` +
            `and an absolute address would send it somewhere else.`
        )
      )
    }
  )

  it('explains why bearer-only delivery is refused', () => {
    expect(() => resolveOptions(given({}, {}, { tokenDelivery: 'bearer' }))).toThrow(
      new Error(
        `[BymaxAuthModule] oauth.centralCallback needs tokenDelivery 'cookie' or 'both': the handoff ends in a ` +
          `redirect, which discards a response body.`
      )
    )
  })

  it.each([[{ allowedHosts: undefined }], [{ allowedHosts: [] }]])(
    'explains the empty allow-list (%j)',
    (central) => {
      expect(() => resolveOptions(given(central))).toThrow(
        new Error(
          `[BymaxAuthModule] oauth.centralCallback.allowedHosts must list at least one host, or ` +
            `oauth.centralCallback.isAllowedHost must be set, or tenantIdResolver must be a ` +
            `registryTenantResolver: without any of them, no sign-in could start.`
        )
      )
    }
  )

  it.each([[{ allowedHosts: undefined }], [{ allowedHosts: [] }]])(
    'accepts the empty allow-list when the registry decides (%j)',
    (central) => {
      const resolved = resolveOptions(
        given(
          central,
          {},
          { tenantIdResolver: registryTenantResolver({ baseDomain: 'app.example.com' }) }
        )
      )

      expect(resolved.oauth?.centralCallback?.enabled).toBe(true)
    }
  )

  it.each([
    ['a resolver that is not a registry resolver', () => 'tenant-1'],
    ['no resolver', undefined]
  ])('still refuses the empty allow-list with %s', (_name, tenantIdResolver) => {
    expect(() => resolveOptions(given({ allowedHosts: [] }, {}, { tenantIdResolver }))).toThrow(
      /must list at least one host/
    )
  })

  it('names the entry that is no host', () => {
    expect(() => resolveOptions(given({ allowedHosts: ['a.example.com', 'bad host'] }))).toThrow(
      new Error(
        `[BymaxAuthModule] oauth.centralCallback.allowedHosts entry 1 is not a host: use 'host', ` +
          `'host:port', or '*.host' with the wildcard as the first label.`
      )
    )
  })

  it('names the provider whose callbackUrl is no URL', () => {
    expect(() =>
      resolveOptions(given({}, { google: { ...GOOGLE, callbackUrl: 'https://' } }))
    ).toThrow(new Error('[BymaxAuthModule] oauth.google.callbackUrl is not an absolute URL.'))
  })

  it('names the provider whose host differs from the first', () => {
    const github = { clientId: 'i', clientSecret: 's', callbackUrl: 'https://other.example.com/cb' }

    expect(() => resolveOptions(given({}, { github }))).toThrow(
      new Error(
        `[BymaxAuthModule] oauth.github.callbackUrl must have the same host as the other providers' ` +
          `when oauth.centralCallback is enabled: one host receives every provider's redirect.`
      )
    )
  })

  it('refuses a provider named handoff in words that say why', () => {
    const handoff = { clientId: 'i', clientSecret: 's', callbackUrl: GOOGLE.callbackUrl }

    expect(() => resolveOptions(given({}, { handoff }))).toThrow(
      new Error(
        `[BymaxAuthModule] oauth.handoff cannot be a provider: 'handoff' is the route a central ` +
          `callback hands the browser to, and a provider of that name would be shadowed by it.`
      )
    )
  })

  it('does not read a callbackUrl held by a block that is no provider', () => {
    expect(() =>
      resolveOptions(
        given({ callbackUrl: 'https://other.example.com/cb' }, {}, { tokenDelivery: 'cookie' })
      )
    ).not.toThrow()
  })
})

describe('oauth.centralCallback — the path of a redirect address', () => {
  it.each([
    ['a space first', '/ x'],
    ['a control character first', '/\u0001x'],
    ['a delete character first', '/\u007fx'],
    ['a second slash', '//x'],
    ['a backslash first', '/\\x'],
    ['a control character later', '/a\tb'],
    ['a delete character later', '/a\u007fb'],
    ['a backslash later', '/a\\b']
  ])('refuses %s', (_name, url) => {
    expect(() => resolveOptions(given({}, { successRedirectUrl: url }))).toThrow(
      /oauth\.successRedirectUrl must be a path/
    )
  })

  it('names the key and the reason when a space follows the slash', () => {
    expect(() => resolveOptions(given({}, { successRedirectUrl: '/ evil.test/x' }))).toThrow(
      new Error(
        `[BymaxAuthModule] oauth.successRedirectUrl must be a path with a single leading '/' when ` +
          `oauth.centralCallback is enabled: the browser comes back to the host the sign-in started on, ` +
          `and an absolute address would send it somewhere else.`
      )
    )
  })

  it.each([['/'], ['/a'], ['/a/b?c=d#e'], ['/!x'], ['/a b']])('accepts %s', (url) => {
    expect(() => resolveOptions(given({}, { successRedirectUrl: url }))).not.toThrow()
  })
})

describe('oauth.centralCallback — the block the services read', () => {
  it('holds an empty list when only a function decides', () => {
    const decide = (): boolean => true

    const central = resolveOptions(given({ allowedHosts: undefined, isAllowedHost: decide })).oauth
      ?.centralCallback

    expect(central?.allowedHosts).toEqual([])
    expect(central?.isAllowedHost).toBe(decide)
  })

  it('holds no function when the host wrote none', () => {
    const central = resolveOptions(given()).oauth?.centralCallback

    expect(central).toBeDefined()
    expect(Object.keys(central ?? {})).not.toContain('isAllowedHost')
  })
})
