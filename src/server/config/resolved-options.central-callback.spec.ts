/**
 * @fileoverview The boot rules of `oauth.centralCallback`: what the mode refuses, what it defaults, and
 * that a provider named `handoff` is refused whether the mode is on or not.
 *
 * @layer Test
 */

import { resolveOptions } from './resolved-options'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'

const GOOGLE = {
  clientId: 'id',
  clientSecret: 'secret',
  callbackUrl: 'https://auth.example.com/auth/oauth/google/callback'
}

/** Valid options with the mode on, a Google provider and an allow-list; `over` replaces top-level groups. */
function given(over: Record<string, unknown> = {}, central: unknown = {}): BymaxAuthModuleOptions {
  const options: Partial<Record<keyof BymaxAuthModuleOptions, unknown>> = {
    jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
    roles: { hierarchy: { MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' },
    oauth: {
      google: { ...GOOGLE },
      centralCallback: { enabled: true, allowedHosts: ['*.example.com'], ...(central as object) }
    },
    ...over
  }
  return options as BymaxAuthModuleOptions
}

function oauthWith(extra: Record<string, unknown>, central: unknown = {}): Record<string, unknown> {
  return {
    oauth: {
      google: { ...GOOGLE },
      centralCallback: { enabled: true, allowedHosts: ['*.example.com'], ...(central as object) },
      ...extra
    }
  }
}

describe('oauth.centralCallback', () => {
  describe('defaults', () => {
    it('is off, with a 60 second handoff, when the block is absent', () => {
      const options = given({ oauth: { google: { ...GOOGLE } } })

      expect(resolveOptions(options).oauth?.centralCallback).toBeUndefined()
    })

    it('is off when enabled is false, and then asks for nothing else', () => {
      const resolved = resolveOptions(
        given({
          tokenDelivery: 'bearer',
          ...oauthWith({ idTokenNonce: 'client' }, { enabled: false, allowedHosts: undefined })
        })
      )

      expect(resolved.oauth?.centralCallback?.enabled).toBe(false)
    })

    it('defaults handoffTtlSeconds to 60 and keeps the allow-list', () => {
      const central = resolveOptions(given()).oauth?.centralCallback

      expect(central?.enabled).toBe(true)
      expect(central?.handoffTtlSeconds).toBe(60)
      expect(central?.allowedHosts).toEqual(['*.example.com'])
    })

    it('keeps a handoffTtlSeconds the host chose', () => {
      expect(
        resolveOptions(given({}, { handoffTtlSeconds: 90 })).oauth?.centralCallback
          ?.handoffTtlSeconds
      ).toBe(90)
    })

    it('copies the allow-list, so a later change by the host grants nothing', () => {
      const hosts = ['a.example.com']
      const resolved = resolveOptions(given({}, { allowedHosts: hosts }))
      hosts.push('evil.example')

      expect(resolved.oauth?.centralCallback?.allowedHosts).toEqual(['a.example.com'])
    })
  })

  describe('shape', () => {
    it.each([
      ['a string', 'yes'],
      ['a number', 1],
      ['null', null]
    ])('refuses a block that is %s', (_name, value) => {
      expect(() =>
        resolveOptions(given({ oauth: { google: GOOGLE, centralCallback: value } }))
      ).toThrow(/oauth\.centralCallback/)
    })

    it.each(['yes', 1, 0, ''])('refuses enabled given as %p', (enabled) => {
      expect(() => resolveOptions(given({}, { enabled }))).toThrow(
        /oauth\.centralCallback\.enabled/
      )
    })

    it.each([9, 121, 10.5, Number.NaN, '60', -1])('refuses handoffTtlSeconds %p', (ttl) => {
      expect(() => resolveOptions(given({}, { handoffTtlSeconds: ttl }))).toThrow(
        /oauth\.centralCallback\.handoffTtlSeconds/
      )
    })

    it.each([10, 120])('accepts handoffTtlSeconds %p', (ttl) => {
      expect(() => resolveOptions(given({}, { handoffTtlSeconds: ttl }))).not.toThrow()
    })

    it('refuses allowedHosts that is not a list of strings', () => {
      expect(() => resolveOptions(given({}, { allowedHosts: 'a.example.com' }))).toThrow(
        /oauth\.centralCallback\.allowedHosts/
      )
      expect(() => resolveOptions(given({}, { allowedHosts: [1] }))).toThrow(
        /oauth\.centralCallback\.allowedHosts/
      )
    })

    it('refuses isAllowedHost that is not a function', () => {
      expect(() => resolveOptions(given({}, { isAllowedHost: 'yes' }))).toThrow(
        /oauth\.centralCallback\.isAllowedHost/
      )
    })
  })

  describe('what the mode requires', () => {
    it.each([
      ['no list and no function', { allowedHosts: undefined }],
      ['an empty list and no function', { allowedHosts: [] }]
    ])('refuses %s', (_name, central) => {
      expect(() => resolveOptions(given({}, central))).toThrow(/allowedHosts/)
    })

    it('accepts a function with no list', () => {
      expect(() =>
        resolveOptions(given({}, { allowedHosts: undefined, isAllowedHost: () => true }))
      ).not.toThrow()
    })

    it.each([
      ['a path', '/dashboard'],
      ['a path with a query', '/dashboard?a=1'],
      ['the root', '/'],
      ['a double slash inside the path', '/a//b']
    ])('accepts a redirect address that is %s', (_name, url) => {
      expect(() =>
        resolveOptions(
          given(oauthWith({ successRedirectUrl: url, mfaRedirectUrl: url, errorRedirectUrl: url }))
        )
      ).not.toThrow()
    })

    it.each([
      ['an absolute https address', 'https://app.example.com/ok'],
      ['a protocol-relative address', '//evil.example/ok'],
      ['a backslash after the slash', '/\\evil.example'],
      ['a relative word', 'dashboard'],
      ['a tab after the slash', '/\t/evil.example'],
      ['a newline after the slash', '/\n/evil.example'],
      ['a dot segment that collapses to a double slash', '/..//evil.example'],
      ['a single dot that collapses to a double slash', '/.//evil.example'],
      ['an escaped dot segment that collapses to a double slash', '/%2e%2e//evil.example']
    ])('refuses %s for each of the three redirect addresses', (_name, url) => {
      for (const key of ['successRedirectUrl', 'mfaRedirectUrl', 'errorRedirectUrl']) {
        expect(() => resolveOptions(given(oauthWith({ [key]: url })))).toThrow(
          new RegExp(`oauth\\.${key}`)
        )
      }
    })

    it('leaves the redirect addresses alone while the mode is off', () => {
      expect(() =>
        resolveOptions(
          given(oauthWith({ successRedirectUrl: 'https://app.example.com/ok' }, { enabled: false }))
        )
      ).not.toThrow()
    })

    it('refuses bearer-only token delivery', () => {
      expect(() => resolveOptions(given({ tokenDelivery: 'bearer' }))).toThrow(/tokenDelivery/)
    })

    it.each(['cookie', 'both'])('accepts tokenDelivery %s', (tokenDelivery) => {
      expect(() => resolveOptions(given({ tokenDelivery }))).not.toThrow()
    })

    it('refuses providers whose callbackUrl hosts differ', () => {
      const oauth = {
        google: { ...GOOGLE },
        github: { ...GOOGLE, callbackUrl: 'https://other.example.com/cb' },
        centralCallback: { enabled: true, allowedHosts: ['*.example.com'] }
      }

      expect(() => resolveOptions(given({ oauth }))).toThrow(/callbackUrl/)
    })

    it('refuses a callbackUrl that does not parse as a URL', () => {
      const oauth = {
        google: { ...GOOGLE, callbackUrl: 'https://' },
        centralCallback: { enabled: true, allowedHosts: ['*.example.com'] }
      }

      expect(() => resolveOptions(given({ oauth }))).toThrow(
        /oauth\.google\.callbackUrl is not an absolute URL/
      )
    })

    it('accepts an ID-token-only provider, which has no callback URL', () => {
      const oauth = {
        google: { ...GOOGLE },
        apple: { audiences: ['com.example.app'] },
        centralCallback: { enabled: true, allowedHosts: ['*.example.com'] }
      }

      expect(() => resolveOptions(given({ oauth }))).not.toThrow()
    })

    it('accepts providers with one host, paths and case aside', () => {
      const oauth = {
        google: { ...GOOGLE },
        github: { ...GOOGLE, callbackUrl: 'https://AUTH.example.com/other/path' },
        centralCallback: { enabled: true, allowedHosts: ['*.example.com'] }
      }

      expect(() => resolveOptions(given({ oauth }))).not.toThrow()
    })

    it('refuses providers whose callbackUrl ports differ', () => {
      const oauth = {
        google: { ...GOOGLE },
        github: { ...GOOGLE, callbackUrl: 'https://auth.example.com:8443/cb' },
        centralCallback: { enabled: true, allowedHosts: ['*.example.com'] }
      }

      expect(() => resolveOptions(given({ oauth }))).toThrow(/callbackUrl/)
    })

    it.each([
      ['an entry with a scheme', 'https://a.example.com'],
      ['an entry with a path', 'a.example.com/x'],
      ['an empty entry', ''],
      ['a wildcard that is not the leading label', 'a.*.example.com'],
      ['two wildcard labels', '*.*.example.com'],
      ['a wildcard with nothing after it', '*.'],
      ['a bare wildcard', '*'],
      ['a wildcard inside a label', 'a*.example.com'],
      ['a wildcard of a single label', '*.com:'],
      ['a wildcard over a top-level domain', '*.com'],
      ['a wildcard over a top-level domain with a port', '*.io:8443']
    ])('refuses an allowedHosts entry that is %s', (_name, entry) => {
      expect(() => resolveOptions(given({}, { allowedHosts: [entry] }))).toThrow(
        /oauth\.centralCallback\.allowedHosts/
      )
    })

    it.each([
      'a.example.com',
      'A.Example.com:8443',
      '*.example.com',
      '*.example.com:8443',
      'localhost:3000'
    ])('accepts the allowedHosts entry %s', (entry) => {
      expect(() => resolveOptions(given({}, { allowedHosts: [entry] }))).not.toThrow()
    })
  })

  describe('a provider named handoff', () => {
    const handoff = { ...GOOGLE }

    it('is refused when the mode is on', () => {
      const oauth = { ...(given().oauth as object), handoff }

      expect(() => resolveOptions(given({ oauth }))).toThrow(/handoff/)
    })

    it('is refused when the mode is off', () => {
      const oauth = { google: { ...GOOGLE }, handoff }

      expect(() => resolveOptions(given({ oauth }))).toThrow(/handoff/)
    })
  })
})
