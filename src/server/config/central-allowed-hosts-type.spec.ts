/**
 * @fileoverview `oauth.centralCallback.allowedHosts` takes a readonly list, so a host that keeps its list as
 * a constant tuple passes it without a copy.
 *
 * @layer Test
 */

import type { OAuthCentralCallbackOptions } from '../interfaces/oauth-options.interface'
import { resolveOptions } from './resolved-options'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'

const HOSTS = ['app.example.com', '*.tenants.example.com'] as const

describe('oauth.centralCallback.allowedHosts as a readonly tuple', () => {
  // Scenario: the list is declared `as const`. Expected: it is a valid option value at compile time and
  // boots, and the resolved list holds the same hosts.
  it('is accepted by the type and by the resolver', () => {
    const central: OAuthCentralCallbackOptions = { enabled: true, allowedHosts: HOSTS }
    const options: BymaxAuthModuleOptions = {
      jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
      roles: { hierarchy: { MEMBER: [] } },
      rateLimit: { clientIpSource: 'peer' },
      oauth: {
        google: {
          clientId: 'id',
          clientSecret: 'secret',
          callbackUrl: 'https://auth.example.com/auth/oauth/google/callback'
        },
        centralCallback: central
      }
    }

    const resolved = resolveOptions(options)

    expect(resolved.oauth?.centralCallback?.allowedHosts).toEqual([...HOSTS])
  })
})
