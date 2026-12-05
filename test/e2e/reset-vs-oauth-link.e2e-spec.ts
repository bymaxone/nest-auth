/**
 * @fileoverview OAuth sign-in: every session of the account is revoked between the account read and
 * the token issue.
 *
 * @layer Test
 */
import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { BYMAX_AUTH_HOOKS } from '../../src/server/bymax-auth.constants'
import type { OAuthLoginResult } from '../../src/server/interfaces/auth-hooks.interface'
import type {
  OAuthProfile,
  OAuthProviderPlugin
} from '../../src/server/interfaces/oauth-provider.interface'
import { OAUTH_PLUGINS } from '../../src/server/oauth/oauth.constants'
import { AuthService } from '../../src/server/services/auth.service'
import { TokenManagerService } from '../../src/server/services/token-manager.service'
import { bootstrapTestApp } from './setup'
import type { BootstrappedTestApp } from './setup'

const TENANT = 'tenant-1'
const PROFILE: OAuthProfile = {
  provider: 'google',
  providerId: 'g-1',
  email: 'oauth@example.com',
  name: 'O',
  emailVerified: true
}
const plugin: OAuthProviderPlugin = {
  name: 'google',
  authorizeUrl: (s: string) => `https://example.com/o?state=${s}`,
  exchangeCode: async () => ({ access_token: 'x', token_type: 'Bearer' }),
  fetchProfile: async () => PROFILE
}

describe('OAuth sign-in vs a reset landing mid-login (E2E)', () => {
  let boot: BootstrappedTestApp
  let next: OAuthLoginResult = { action: 'create' }

  beforeEach(async () => {
    boot = await bootstrapTestApp(
      {
        oauth: {
          google: { clientId: 'a', clientSecret: 'b', callbackUrl: 'https://app.example.com/cb' }
        }
      },
      {
        controllers: { auth: true, mfa: true, passwordReset: true, sessions: true, oauth: true },
        extraModuleProviders: [
          { provide: BYMAX_AUTH_HOOKS, useValue: { onOAuthLogin: async () => next } }
        ],
        mutateBuilder: (b) => b.overrideProvider(OAUTH_PLUGINS).useValue([plugin]) as typeof b
      }
    )
  })
  afterEach(async () => {
    await boot.app.close()
  })

  async function callback(app: INestApplication): Promise<request.Response> {
    const init = await request(app.getHttpServer()).get('/oauth/google').query({ tenantId: TENANT })
    const state = new URL(init.headers['location'] as string).searchParams.get('state') ?? ''
    return request(app.getHttpServer())
      .get('/oauth/google/callback')
      .set('Cookie', `oauth_state=${state}`)
      .query({ code: 'c', state })
  }

  // Scenario: an existing account is linked by an OAuth sign-in, and all its sessions are revoked
  // after the link and before the tokens are issued. Expected: the callback is refused and the
  // token is unusable. Why: the session write carries the epoch read first.
  it('leaves no usable session when a revocation lands before the tokens are issued', async () => {
    const created = await callback(boot.app)
    const userId = (created.body as { user: { id: string } }).user.id
    next = { action: 'link', userId } as OAuthLoginResult
    const tokens = boot.app.get(TokenManagerService)
    const issue = tokens.issueTokens.bind(tokens)
    jest.spyOn(tokens, 'issueTokens').mockImplementationOnce(async (...a) => {
      await boot.app.get(AuthService).revokeAllSessions({ userId, tenantId: TENANT })
      return issue(...a)
    })
    const res = await callback(boot.app)
    const t = (res.body as { accessToken?: string }).accessToken ?? ''
    const me = await request(boot.app.getHttpServer())
      .get('/me')
      .set('Authorization', `Bearer ${t}`)
    expect({ callback: res.status, me: me.status }).toEqual({ callback: 401, me: 401 })
  })
})
