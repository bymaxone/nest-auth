/**
 * @fileoverview The handoff path of `oauth.centralCallback`: its default under the route prefix, the checks on the
 * path a host writes, and the boot refusal of a `callbackUrl` whose mount is not `/<routePrefix>`.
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

/** Valid options with the mode on; `central` and `over` replace what they name. */
function given(
  central: Record<string, unknown> = {},
  over: Record<string, unknown> = {},
  google: Record<string, unknown> = {}
): BymaxAuthModuleOptions {
  return {
    jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
    roles: { hierarchy: { MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' },
    oauth: {
      google: { ...GOOGLE, ...google },
      centralCallback: { enabled: true, allowedHosts: ['*.example.com'], ...central }
    },
    ...over
  } as BymaxAuthModuleOptions
}

function handoffPathOf(options: BymaxAuthModuleOptions): string | undefined {
  return resolveOptions(options).oauth?.centralCallback?.handoffPath
}

describe('oauth.centralCallback.handoffPath', () => {
  describe('the resolved value', () => {
    it('defaults to /<routePrefix>/oauth/handoff', () => {
      expect(handoffPathOf(given())).toBe('/auth/oauth/handoff')
    })

    it.each([
      ['', '/oauth/handoff', '/oauth/google/callback'],
      ['/', '/oauth/handoff', '/oauth/google/callback'],
      ['/api/auth/', '/api/auth/oauth/handoff', '/api/auth/oauth/google/callback'],
      ['api//auth', '/api/auth/oauth/handoff', '/api/auth/oauth/google/callback']
    ])(
      'builds the default from routePrefix %p without doubling a slash',
      (routePrefix, path, callback) => {
        const options = given(
          {},
          { routePrefix, cookies: { refreshCookiePath: '/x' } },
          { callbackUrl: `https://auth.example.com${callback}` }
        )

        expect(handoffPathOf(options)).toBe(path)
      }
    )

    it('keeps the path the host wrote', () => {
      expect(handoffPathOf(given({ handoffPath: '/api/v2/auth/oauth/handoff' }))).toBe(
        '/api/v2/auth/oauth/handoff'
      )
      expect(handoffPathOf(given({ handoffPath: '/oauth/handoff' }))).toBe('/oauth/handoff')
    })

    it('is resolved when the mode is off too, from the route prefix', () => {
      const off = given({ enabled: false })

      expect(handoffPathOf(off)).toBe('/auth/oauth/handoff')
    })
  })

  describe('the path the host writes', () => {
    it.each([
      ['an empty string', ''],
      ['no leading slash', 'api/auth/oauth/handoff'],
      ['two leading slashes', '//evil.example/oauth/handoff'],
      ['a backslash', '/\\evil.example/oauth/handoff'],
      ['an absolute address', 'https://app.example.com/oauth/handoff']
    ])('refuses %s as not a path', (_name, handoffPath) => {
      expect(() => resolveOptions(given({ handoffPath }))).toThrow(
        /oauth\.centralCallback\.handoffPath must be a path/
      )
    })

    it.each([
      '/api//auth/oauth/handoff',
      '/api/auth//oauth/handoff',
      '/api/auth/oauth//handoff',
      '/api///oauth/handoff'
    ])('refuses %p: the router answers 404 to an empty segment', (handoffPath) => {
      expect(() => resolveOptions(given({ handoffPath }))).toThrow(
        /oauth\.centralCallback\.handoffPath must be a path/
      )
    })

    it('says in full what the shape rule asks and why', () => {
      expect(() => resolveOptions(given({ handoffPath: '/api//oauth/handoff' }))).toThrow(
        new Error(
          "[BymaxAuthModule] oauth.centralCallback.handoffPath must be a path with a single leading '/', no '//' " +
            'anywhere in it, and no query or fragment: the browser is sent to it on the host the sign-in started on, ' +
            'and the router answers 404 to a path with an empty segment.'
        )
      )
    })

    it('says in full what the ending rule asks and why', () => {
      expect(() => resolveOptions(given({ handoffPath: '/api/auth' }))).toThrow(
        new Error(
          "[BymaxAuthModule] oauth.centralCallback.handoffPath must end in '/oauth/handoff': that is the " +
            'route the library mounts, and a path that ends elsewhere would send the browser to a route that does not redeem the code.'
        )
      )
    })

    it.each(['/api/oauth/handoff?x=1', '/api/oauth/handoff#x', '/api/oauth/handoff?'])(
      'refuses %p: no query and no fragment',
      (handoffPath) => {
        expect(() => resolveOptions(given({ handoffPath }))).toThrow(
          /oauth\.centralCallback\.handoffPath must be a path/
        )
      }
    )

    it.each([
      '/api/auth',
      '/api/auth/oauth/handoff/',
      '/api/auth/oauth/google',
      '/oauth/handoffs',
      '/handoff'
    ])('refuses %p: it does not end in /oauth/handoff', (handoffPath) => {
      expect(() => resolveOptions(given({ handoffPath }))).toThrow(
        /oauth\.centralCallback\.handoffPath must end in '\/oauth\/handoff'/
      )
    })

    it.each([42, true, {}, ['/oauth/handoff']])('refuses %p as not a string', (handoffPath) => {
      expect(() => resolveOptions(given({ handoffPath }))).toThrow(
        /oauth\.centralCallback\.handoffPath must be a string/
      )
    })

    it('is not checked when the mode is off', () => {
      expect(() => resolveOptions(given({ enabled: false, handoffPath: '/nowhere' }))).not.toThrow()
    })
  })

  describe('a callbackUrl whose mount is not /<routePrefix>', () => {
    const globalPrefix = { callbackUrl: 'https://auth.example.com/api/oauth/google/callback' }

    it('is refused when handoffPath is not set, naming the option, the mount, the prefix and the path to write', () => {
      let message = ''
      try {
        resolveOptions(given({}, {}, globalPrefix))
      } catch (err) {
        message = (err as Error).message
      }

      expect(message).toContain('oauth.google.callbackUrl')
      expect(message).toContain("mounted at '/api/'")
      expect(message).toContain("routePrefix is 'auth'")
      expect(message).toContain("would go to '/auth/oauth/handoff'")
      expect(message).toContain('oauth.centralCallback.handoffPath')
      expect(message).toContain("'/api/oauth/handoff'")
    })

    it.each([
      ['a global prefix alone', 'auth', 'https://auth.example.com/api/oauth/google/callback'],
      ['a mount at the root', 'auth', 'https://auth.example.com/oauth/google/callback'],
      [
        'a prefix before the route prefix',
        'auth',
        'https://auth.example.com/api/auth/oauth/google/callback'
      ],
      ['a version segment', 'auth', 'https://auth.example.com/v1/auth/oauth/google/callback'],
      ['a second prefix', 'auth', 'https://auth.example.com/a/b/oauth/google/callback'],
      [
        'an empty route prefix under a mount',
        '',
        'https://auth.example.com/api/oauth/google/callback'
      ],
      [
        'a route prefix under no mount',
        'api/auth',
        'https://auth.example.com/auth/oauth/google/callback'
      ]
    ])('is refused for %s', (_name, routePrefix, callbackUrl) => {
      expect(() =>
        resolveOptions(
          given({}, { routePrefix, cookies: { refreshCookiePath: '/x' } }, { callbackUrl })
        )
      ).toThrow(/shows the controllers mounted at/)
    })

    it('names the root mount as /, and writes the handoff path under it', () => {
      expect(() =>
        resolveOptions(
          given({}, {}, { callbackUrl: 'https://auth.example.com/oauth/google/callback' })
        )
      ).toThrow(/mounted at '\/'.*'\/oauth\/handoff'\./s)
    })

    it('is accepted when handoffPath is set', () => {
      expect(() =>
        resolveOptions(given({ handoffPath: '/api/oauth/handoff' }, {}, globalPrefix))
      ).not.toThrow()
    })

    it.each([
      [
        'a mount equal to the route prefix',
        'auth',
        'https://auth.example.com/auth/oauth/google/callback'
      ],
      [
        'a mount equal to a multi-segment route prefix',
        '/api/auth/',
        'https://auth.example.com/api/auth/oauth/google/callback'
      ],
      [
        'a mount at the root with an empty route prefix',
        '',
        'https://auth.example.com/oauth/google/callback'
      ],
      ['a path that does not end that way', 'auth', 'https://auth.example.com/api/google/callback'],
      ['a path for another provider', 'auth', 'https://auth.example.com/api/oauth/apple/callback'],
      ['no path', 'auth', 'https://auth.example.com']
    ])('is not refused for %s', (_name, routePrefix, callbackUrl) => {
      expect(() =>
        resolveOptions(
          given({}, { routePrefix, cookies: { refreshCookiePath: '/x' } }, { callbackUrl })
        )
      ).not.toThrow()
    })

    it('is not checked when the mode is off', () => {
      expect(() => resolveOptions(given({ enabled: false }, {}, globalPrefix))).not.toThrow()
    })

    describe('the form of the address', () => {
      const withPrefix = (routePrefix: string, callbackUrl: string): BymaxAuthModuleOptions =>
        given({}, { routePrefix, cookies: { refreshCookiePath: '/x' } }, { callbackUrl })

      it('is accepted with one trailing slash, which the router serves', () => {
        expect(() =>
          resolveOptions(withPrefix('auth', 'https://auth.example.com/auth/oauth/google/callback/'))
        ).not.toThrow()
      })

      it('is refused with one trailing slash after a mount that is not the route prefix', () => {
        expect(() =>
          resolveOptions(given({}, {}, { callbackUrl: `${globalPrefix.callbackUrl}/` }))
        ).toThrow(/shows the controllers mounted at '\/api\/'/)
      })

      it.each([
        ['before the mount', '//auth/oauth/google/callback'],
        ['inside the mount', '/auth//oauth/google/callback'],
        ['inside the tail', '/auth/oauth//google/callback'],
        ['before callback', '/auth/oauth/google//callback'],
        ['at the end', '/auth/oauth/google/callback//'],
        ['at the end, three slashes', '/auth/oauth/google/callback///']
      ])('is refused with an empty segment %s, whatever the mount is', (_where, path) => {
        expect(() => resolveOptions(withPrefix('auth', `https://auth.example.com${path}`))).toThrow(
          new Error(
            `[BymaxAuthModule] oauth.google.callbackUrl has an empty segment in its path '${path}': the router ` +
              `answers 404 to a path with '//', so the provider's redirect would never reach the callback. Write the ` +
              `callbackUrl without '//', or set oauth.centralCallback.handoffPath if a proxy merges the slashes.`
          )
        )
      })

      it('leaves the query of the callbackUrl out of the message about an empty segment', () => {
        const callbackUrl =
          'https://auth.example.com/auth//oauth/google/callback?client_secret=hush#frag'
        expect(() => resolveOptions(withPrefix('auth', callbackUrl))).toThrow(
          expect.objectContaining({
            message: expect.not.stringMatching(/hush|client_secret|frag|\?/)
          })
        )
      })

      it('lets a host that sets handoffPath boot with an empty segment, as a proxy that merges slashes serves it', () => {
        expect(() =>
          resolveOptions(
            given(
              { handoffPath: '/auth/oauth/handoff' },
              { routePrefix: 'auth' },
              { callbackUrl: 'https://auth.example.com/auth//oauth/google/callback//' }
            )
          )
        ).not.toThrow()
      })

      it.each([
        [
          'raw',
          'raw',
          'autenticação',
          'https://auth.example.com/autenticação/oauth/google/callback'
        ],
        [
          'raw',
          'percent-encoded',
          'autenticação',
          'https://auth.example.com/autentica%C3%A7%C3%A3o/oauth/google/callback'
        ],
        [
          'percent-encoded',
          'raw',
          'autentica%C3%A7%C3%A3o',
          'https://auth.example.com/autenticação/oauth/google/callback'
        ],
        [
          'percent-encoded',
          'percent-encoded',
          'autentica%C3%A7%C3%A3o',
          'https://auth.example.com/autentica%C3%A7%C3%A3o/oauth/google/callback'
        ]
      ])(
        'accepts a non-ASCII mount with the routePrefix %s and the callbackUrl %s',
        (_prefixForm, _urlForm, routePrefix, callbackUrl) => {
          expect(() => resolveOptions(withPrefix(routePrefix, callbackUrl))).not.toThrow()
        }
      )

      it('refuses another non-ASCII mount', () => {
        expect(() =>
          resolveOptions(
            withPrefix('autenticação', 'https://auth.example.com/outra/oauth/google/callback')
          )
        ).toThrow(/shows the controllers mounted at '\/outra\/'/)
      })

      it('does not throw on a malformed percent sequence in the route prefix', () => {
        expect(() =>
          resolveOptions(withPrefix('a%zz', 'https://auth.example.com/a%zz/oauth/google/callback'))
        ).not.toThrow()
      })

      it('skips an entry of the group that is not a provider and holds nothing', () => {
        const options = given()
        Object.assign(options.oauth as object, { successRedirectUrl: undefined })

        expect(() => resolveOptions(options)).not.toThrow()
      })
    })
  })
})
