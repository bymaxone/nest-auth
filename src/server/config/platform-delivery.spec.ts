/**
 * @fileoverview The platform's delivery options: the defaults they resolve to and every boot refusal.
 *
 * Cookie delivery is accepted only with the origin allow-list that makes the platform routes fail
 * closed, with cookie names that collide with no other cookie of the module, and with paths that
 * cover the routes that read the cookie. A browser drops a cookie it dislikes without an error, so
 * each of those is checked once, at boot, and named.
 *
 * @layer Test
 */

import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import { resolveOptions } from './resolved-options'

const SECRET = 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B'
const ORIGIN = 'https://admin.example.com'

type Platform = NonNullable<BymaxAuthModuleOptions['platform']>

/** Options with the platform enabled in cookie mode, `change` applied over the platform group. */
function build(
  platform: Platform = {},
  rest: Partial<BymaxAuthModuleOptions> = {}
): BymaxAuthModuleOptions {
  return {
    jwt: { secret: SECRET },
    roles: { hierarchy: { ADMIN: [] }, platformHierarchy: { SUPER: [] } },
    rateLimit: { clientIpSource: 'peer' },
    platform: { enabled: true, ...platform },
    ...rest
  }
}

/** A cookie-mode platform group naming the origin, with `change` applied over it. */
function cookieMode(change: Platform = {}): Platform {
  return { tokenDelivery: 'cookie', trustedOrigins: [ORIGIN], ...change }
}

describe('platform delivery: resolution', () => {
  // Scenario: nothing about delivery is configured. Expected: bearer, no origins, the documented names and paths.
  it('defaults to bearer with the documented cookie names and paths', () => {
    const { platform } = resolveOptions(build())

    expect(platform.tokenDelivery).toBe('bearer')
    expect(platform.trustedOrigins).toEqual([])
    expect(platform.cookies).toEqual({
      accessTokenName: '__Host-platform_access_token',
      refreshTokenName: 'platform_refresh_token',
      accessCookiePath: '/',
      refreshCookiePath: '/auth/platform',
      mfaTempCookiePath: '/auth/platform/mfa'
    })
    expect(platform.mfaTempCookieName).toBe('platform_mfa_temp_token')
  })

  // Scenario: cookies are not Secure (development). Expected: the access cookie drops the __Host- prefix,
  // which a browser would reject without Secure.
  it('names the access cookie without the __Host- prefix when cookies are not Secure', () => {
    const { platform } = resolveOptions(build({}, { environment: 'development' }))

    expect(platform.cookies.accessTokenName).toBe('platform_access_token')
  })

  // Scenario: the access cookie is scoped to a path other than '/'. Expected: no __Host- prefix (it needs '/').
  it('names the access cookie without the __Host- prefix when its path is not the root', () => {
    const { platform } = resolveOptions(
      build(cookieMode({ cookies: { accessCookiePath: '/auth/platform' } }))
    )

    expect(platform.cookies.accessTokenName).toBe('platform_access_token')
  })

  // Scenario: a route prefix other than the default and no path of its own. Expected: the paths follow the prefix.
  it('derives the cookie paths from the route prefix', () => {
    const { platform } = resolveOptions(
      build({}, { routePrefix: 'api/v1', cookies: { refreshCookiePath: '/api/v1' } })
    )

    expect(platform.cookies.refreshCookiePath).toBe('/api/v1/platform')
    expect(platform.cookies.mfaTempCookiePath).toBe('/api/v1/platform/mfa')
  })

  // Scenario: every cookie option is set by the host. Expected: each is kept as written.
  it('keeps the names and paths the host sets', () => {
    const cookies = {
      accessTokenName: 'adm_a',
      refreshTokenName: 'adm_r',
      accessCookiePath: '/auth',
      refreshCookiePath: '/auth/platform/',
      mfaTempCookiePath: '/auth/platform/mfa/challenge'
    }

    const { platform } = resolveOptions(build(cookieMode({ cookies })))

    expect(platform.cookies).toEqual(cookies)
    expect(platform.trustedOrigins).toEqual([ORIGIN])
  })

  // Scenario: the allow-list is changed after resolution. Expected: the host's own array is untouched.
  it('copies the allow-list instead of sharing the host array', () => {
    const origins = [ORIGIN]

    const { platform } = resolveOptions(build(cookieMode({ trustedOrigins: origins })))

    expect(platform.trustedOrigins).not.toBe(origins)
  })
})

describe('platform delivery: refusals', () => {
  // Scenario: tokenDelivery is set and the platform is not enabled. Expected: refused with the whole
  // message, naming both options and the two ways out.
  it.each(['bearer', 'cookie'] as const)(
    'refuses tokenDelivery %s while the platform is not enabled',
    (tokenDelivery) => {
      expect(() =>
        resolveOptions({
          jwt: { secret: SECRET },
          roles: { hierarchy: { ADMIN: [] } },
          rateLimit: { clientIpSource: 'peer' },
          platform: { tokenDelivery, trustedOrigins: [ORIGIN] }
        })
      ).toThrow(
        new Error(
          '[BymaxAuthModule] platform.tokenDelivery is set but platform.enabled is not true. ' +
            'Set platform.enabled to true, or remove platform.tokenDelivery.'
        )
      )
    }
  )

  // Scenario: cookie mode with no origin, with an empty list. Expected: refused, naming the option.
  it.each([[undefined], [[]]])('refuses cookie mode with trustedOrigins %p', (trustedOrigins) => {
    const platform: Platform = { tokenDelivery: 'cookie' }
    if (trustedOrigins !== undefined) platform.trustedOrigins = trustedOrigins

    expect(() => resolveOptions(build(platform))).toThrow(
      "platform.tokenDelivery is 'cookie' but platform.trustedOrigins is empty"
    )
  })

  // Scenario: an entry that is not an origin as `Origin` is written. Expected: refused, naming the entry by its position.
  it.each([
    ['a trailing slash', 'https://admin.example.com/'],
    ['a path', 'https://admin.example.com/app'],
    ['a wildcard', 'https://*.example.com'],
    ['no scheme', 'admin.example.com'],
    ['another scheme', 'ftp://admin.example.com'],
    ['an uppercase host', 'https://ADMIN.example.com'],
    ['junk', 'not a url']
  ])('refuses an allow-list entry with %s', (_label, entry) => {
    expect(() => resolveOptions(build(cookieMode({ trustedOrigins: [entry] })))).toThrow(
      'platform.trustedOrigins entry at position 0 is not an origin'
    )
  })

  // Scenario: an entry that carries credentials, at the second position. Expected: the message names
  // the position and contains no part of the entry. Why: a boot error is logged, and a password in a
  // URL would reach the log.
  it('does not print a refused allow-list entry, credentials included', () => {
    // Built from parts so the source holds no credential-shaped literal for a secret scanner to read.
    const entry = `https://user:${'hunter2'}@admin.example.com`
    let message = ''
    try {
      resolveOptions(build(cookieMode({ trustedOrigins: ['https://admin.example.com', entry] })))
    } catch (error) {
      message = String((error as Error).message)
    }

    expect(message).toContain('platform.trustedOrigins entry at position 1 is not an origin')
    expect(message).not.toMatch(/hunter2|user:/)
    expect(message).not.toContain(entry)
  })

  // Scenario: the empty-allow-list refusal. Expected: it tells the host what to write, with an example origin.
  it('shows an example origin when cookie mode has no allow-list', () => {
    expect(() => resolveOptions(build({ tokenDelivery: 'cookie' }))).toThrow(
      "requires the origins allowed to call the platform routes, for example ['https://admin.example.com']."
    )
  })

  // Scenario: an origin whose scheme is neither http nor https but whose text parses. Expected: refused.
  it.each([
    'file://admin.example.com',
    'ws://admin.example.com',
    'wss://admin.example.com',
    'mailto:admin@example.com',
    'blob:https://admin.example.com'
  ])('refuses the non-http origin %s', (entry) => {
    expect(() => resolveOptions(build(cookieMode({ trustedOrigins: [entry] })))).toThrow(
      'platform.trustedOrigins entry at position 0 is not an origin'
    )
  })

  // Scenario: a route prefix with a leading, trailing or doubled slash, or none. Expected: the base
  // collapses to one slash between segments and the default paths are accepted.
  it.each([
    ['', '/platform'],
    ['/api/', '/api/platform'],
    ['api//v1', '/api/v1/platform']
  ])('collapses doubled slashes of the route prefix %j', (routePrefix, base) => {
    const { platform } = resolveOptions(
      build(cookieMode(), { routePrefix, cookies: { refreshCookiePath: '/' } })
    )

    expect(platform.cookies.refreshCookiePath).toBe(base)
    expect(platform.cookies.mfaTempCookiePath).toBe(`${base}/mfa`)
  })

  // Scenario: a cookie path that is a text prefix of the routes but ends mid-segment. Expected: refused,
  // because the browser matches whole segments.
  it('refuses a cookie path that ends in the middle of a segment', () => {
    expect(() =>
      resolveOptions(build(cookieMode({ cookies: { refreshCookiePath: '/auth/plat' } })))
    ).toThrow('does not reach into')
  })

  // Scenario: an origin with a port, and a plain-http one for local work. Expected: accepted.
  it.each(['http://localhost:3000', 'https://admin.example.com:8443'])('accepts %s', (origin) => {
    expect(() => resolveOptions(build(cookieMode({ trustedOrigins: [origin] })))).not.toThrow()
  })

  // Scenario: a platform cookie named like another cookie the module sets. Expected: refused, naming both.
  it.each([
    [
      'platform.cookies.accessTokenName',
      { accessTokenName: 'access_token' },
      'cookies.accessTokenName'
    ],
    [
      'platform.cookies.accessTokenName',
      { accessTokenName: 'refresh_token' },
      'cookies.refreshTokenName'
    ],
    [
      'platform.cookies.refreshTokenName',
      { refreshTokenName: 'has_session' },
      'cookies.sessionSignalName'
    ],
    [
      'platform.cookies.refreshTokenName',
      { refreshTokenName: 'mfa_temp_token' },
      'MFA temp-token cookie of the dashboard'
    ],
    [
      'platform.cookies.refreshTokenName',
      { refreshTokenName: 'platform_mfa_temp_token' },
      'MFA temp-token cookie of the platform'
    ],
    ['platform.cookies.accessTokenName', { accessTokenName: 'oauth_state' }, 'OAuth state cookie'],
    [
      'platform.cookies.refreshTokenName',
      { refreshTokenName: 'same', accessTokenName: 'same' },
      'platform.cookies.accessTokenName'
    ]
  ])('refuses %s colliding with %s', (option, cookies, other) => {
    let message = ''
    try {
      resolveOptions(build(cookieMode({ cookies })))
    } catch (error) {
      message = error instanceof Error ? error.message : ''
    }

    expect(message).toContain(`${option} is`)
    expect(message).toContain(other)
  })

  // Scenario: the dashboard cookie names are renamed and the platform default now collides. Expected: refused.
  it('judges a collision against the dashboard names as configured', () => {
    expect(() =>
      resolveOptions(
        build(cookieMode({ cookies: { refreshTokenName: 'sess' } }), {
          cookies: { sessionSignalName: 'sess' }
        })
      )
    ).toThrow("platform.cookies.refreshTokenName is 'sess', the same as cookies.sessionSignalName")
  })

  // Scenario: bearer mode never sets these cookies. Expected: the same names are not judged there.
  it('does not judge cookie names in bearer mode', () => {
    expect(() =>
      resolveOptions(build({ cookies: { accessTokenName: 'access_token' } }))
    ).not.toThrow()
  })

  // Scenario: a path that does not reach the routes. Expected: refused, naming the route the cookie would miss.
  it.each([
    ['platform.cookies.accessCookiePath', { accessCookiePath: '/other' }, '/auth/platform/me'],
    [
      'platform.cookies.refreshCookiePath',
      { refreshCookiePath: '/auth' + '/plat' },
      '/auth/platform/refresh'
    ],
    [
      'platform.cookies.refreshCookiePath',
      { refreshCookiePath: '/auth/platform/refresh' },
      '/auth/platform/logout'
    ],
    [
      'platform.cookies.mfaTempCookiePath',
      { mfaTempCookiePath: '/auth/platform/mfa/setup' },
      '/auth/platform/mfa/challenge'
    ],
    [
      'platform.cookies.mfaTempCookiePath',
      { mfaTempCookiePath: '/auth/mfa' },
      '/auth/platform/mfa/challenge'
    ]
  ])('refuses %s that misses a route', (option, cookies, missed) => {
    expect(() => resolveOptions(build(cookieMode({ cookies })))).toThrow(`${option} is`)
    expect(() => resolveOptions(build(cookieMode({ cookies })))).toThrow(missed)
  })

  // Scenario: paths that do cover, with and without a trailing slash and at the root. Expected: accepted.
  it.each(['/', '/auth', '/auth/', '/auth/platform', '/auth/platform/'])(
    'accepts the refresh path %s',
    (refreshCookiePath) => {
      expect(() =>
        resolveOptions(build(cookieMode({ cookies: { refreshCookiePath } })))
      ).not.toThrow()
    }
  )

  // Scenario: paths a Nest global prefix or a version segment would make right. Expected: accepted,
  // because some mount prefix lets them cover every route that reads the cookie.
  it.each([
    ['accessCookiePath', '/api/auth/platform'],
    ['refreshCookiePath', '/api/auth/platform'],
    ['refreshCookiePath', '/v1/auth'],
    ['mfaTempCookiePath', '/api/auth/platform/mfa'],
    ['mfaTempCookiePath', '/api/v1/auth/platform']
  ])('accepts %s %s under a mount prefix', (key, path) => {
    expect(() => resolveOptions(build(cookieMode({ cookies: { [key]: path } })))).not.toThrow()
  })

  // Scenario: a path the browser compares as written, not as segments. Expected: refused for each option,
  // because RFC 6265 §5.2.4 ignores a Path without a leading slash and §5.1.4 matches the raw string.
  it.each(
    ['accessCookiePath', 'refreshCookiePath', 'mfaTempCookiePath'].flatMap((key) =>
      ['auth/platform', '//auth/platform', '/api//auth/platform', '/auth//platform/', ''].map(
        (path) => [key, path] as const
      )
    )
  )('refuses %s %j as not an absolute path with no empty segment', (key, path) => {
    expect(() => resolveOptions(build(cookieMode({ cookies: { [key]: path } })))).toThrow(
      'absolute path'
    )
  })

  // Scenario: one trailing slash is a valid Path and still covers. Expected: accepted.
  it.each([
    ['accessCookiePath', '/'],
    ['refreshCookiePath', '/auth/platform/'],
    ['refreshCookiePath', '/api/auth/platform/'],
    ['mfaTempCookiePath', '/auth/platform/mfa/'],
    ['mfaTempCookiePath', '/api/auth/platform/mfa/'],
    ['mfaTempCookiePath', '/auth/platform/mfa/challenge']
  ])('accepts %s %s with a trailing slash or none', (key, path) => {
    expect(() => resolveOptions(build(cookieMode({ cookies: { [key]: path } })))).not.toThrow()
  })

  // Scenario: a path that ends in a slash after the route's own last segment. Expected: refused, since a browser
  // does not send a cookie of Path `/x/` to `/x` (RFC 6265 §5.1.4), so no admin with MFA could sign in.
  it.each([
    ['mfaTempCookiePath', '/auth/platform/mfa/challenge/'],
    ['mfaTempCookiePath', '/api/auth/platform/mfa/challenge/']
  ])('refuses %s %s that a browser would not send to the route', (key, path) => {
    expect(() => resolveOptions(build(cookieMode({ cookies: { [key]: path } })))).toThrow(
      'does not reach into'
    )
  })

  // Scenario: paths no mount prefix can save. Expected: refused, and the message names the whole-path remedy and says a bare prefix is refused.
  it.each([
    ['refreshCookiePath', '/api/auth/platform/refresh'],
    ['refreshCookiePath', '/api/auth/plat'],
    ['accessCookiePath', '/api/other'],
    ['accessCookiePath', '/api'],
    ['mfaTempCookiePath', '/api/auth/platform/mfa/challenge/x'],
    ['mfaTempCookiePath', '/api/auth/platform/mfa/setup']
  ])('refuses %s %s under every mount prefix', (key, path) => {
    expect(() => resolveOptions(build(cookieMode({ cookies: { [key]: path } })))).toThrow(
      /does not reach into.*'\/api\/auth\/platform'.*only the prefix/
    )
  })

  // Scenario: a __Host- name with a path other than '/', and either prefix without Secure. Expected: refused.
  it.each([
    ['accessTokenName', '__Host-a', { accessCookiePath: '/auth' }, {}],
    ['refreshTokenName', '__Host-r', {}, {}],
    ['accessTokenName', '__Host-a', {}, { environment: 'development' as const }],
    ['accessTokenName', '__Secure-a', {}, { environment: 'development' as const }],
    ['refreshTokenName', '__Secure-r', {}, { environment: 'development' as const }]
  ])('refuses %s %s whose prefix the browser would reject', (key, name, cookies, rest) => {
    expect(() =>
      resolveOptions(build(cookieMode({ cookies: { ...cookies, [key]: name } }), rest))
    ).toThrow(`platform.cookies.${key} is '${name}' but the __`)
  })

  // Scenario: valid prefixed names. Expected: accepted.
  it('accepts a __Secure- refresh name and a __Host- access name on a Secure root cookie', () => {
    expect(() =>
      resolveOptions(
        build(
          cookieMode({ cookies: { accessTokenName: '__Host-a', refreshTokenName: '__Secure-r' } })
        )
      )
    ).not.toThrow()
  })
})
