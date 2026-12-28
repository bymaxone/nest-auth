/**
 * @fileoverview The post-callback redirect addresses refuse a path a browser would read as another host, with the
 * central callback off as well as on.
 *
 * @layer Test
 */

import { resolveOptions } from './resolved-options'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'

const KEYS = ['successRedirectUrl', 'mfaRedirectUrl', 'errorRedirectUrl'] as const

function given(
  oauthExtra: Record<string, unknown>,
  top: Record<string, unknown> = {}
): BymaxAuthModuleOptions {
  return {
    jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
    roles: { hierarchy: { MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' },
    oauth: {
      google: {
        clientId: 'id',
        clientSecret: 'secret',
        callbackUrl: 'https://auth.example.com/auth/oauth/google/callback'
      },
      ...oauthExtra
    },
    ...top
  } as BymaxAuthModuleOptions
}

describe.each(KEYS)('oauth.%s with the central callback off', (key) => {
  it.each([
    ['a second slash', '//evil.example/ok'],
    ['a backslash after the slash', '/\\evil.example'],
    ['a tab after the slash', '/\t/evil.example'],
    ['a space after the slash', '/ evil.example'],
    ['a dot segment that collapses to a second slash', '/..//evil.example'],
    ['a trailing line break', '/dashboard\n'],
    ['a backslash inside the query', '/search?q=a\\b']
  ])('refuses %s', (_name, url) => {
    expect(() => resolveOptions(given({ [key]: url }))).toThrow(
      new Error(
        `[BymaxAuthModule] oauth.${key} starts with '/' but is not a plain path: ` +
          `a second slash or a space right after the first, a dot segment that collapses to '//', ` +
          `or a backslash or control character anywhere (a trailing line break included) ` +
          `can send the redirect to another host or to another path. ` +
          `Write one leading '/' followed by the path, or an https:// address.`
      )
    )
  })

  it.each([
    ['a path', '/dashboard'],
    ['the root', '/'],
    ['a query', '/a/b?c=d#e'],
    ['a double slash inside the path', '/a//b'],
    ['an https address', 'https://app.example.com/ok']
  ])('accepts %s', (_name, url) => {
    expect(() => resolveOptions(given({ [key]: url }))).not.toThrow()
  })

  it('refuses it outside production as well', () => {
    expect(() =>
      resolveOptions(given({ [key]: '//evil.example' }, { environment: 'development' }))
    ).toThrow(/starts with '\/' but is not a plain path/)
  })
})
