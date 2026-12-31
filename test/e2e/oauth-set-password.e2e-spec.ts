/**
 * @fileoverview An account created by a provider sign-in sets its first password, and keeps its
 * provider link.
 *
 * The chain runs through the real OAuth redirect and callback, with no hand-written row: the
 * first callback creates the account with no password, `POST /password/set` stores one, a second
 * callback with the same provider subject lands on the same account, and the address and
 * password sign in to it as well.
 */

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import type {
  OAuthProfile,
  OAuthProviderPlugin
} from '../../src/server/interfaces/oauth-provider.interface'
import { OAUTH_PLUGINS } from '../../src/server/oauth/oauth.constants'
import type { MockUserRepository } from './setup'
import { bootstrapTestApp } from './setup'

const TENANT = 'tenant-1'
const NEW_PASSWORD = 'Provider-Account-Passphrase-1'
const PROFILE: OAuthProfile = {
  provider: 'google',
  providerId: 'google-subject-732',
  email: 'provider-first@example.com',
  name: 'Provider First',
  emailVerified: true
}
const PLUGIN: OAuthProviderPlugin = {
  name: 'google',
  authorizeUrl: (state: string) => `https://example.com/oauth/google?state=${state}`,
  exchangeCode: async () => ({ access_token: 'mock-access-token', token_type: 'Bearer' }),
  fetchProfile: async () => PROFILE
}

interface SignedIn {
  accessToken: string
  refreshToken: string
  user: { id: string; hasPassword: boolean }
}

describe('set password on a provider account (E2E)', () => {
  let app: INestApplication
  let repo: MockUserRepository

  beforeEach(async () => {
    const boot = await bootstrapTestApp(
      {
        oauth: {
          google: {
            clientId: 'set-password-client',
            clientSecret: 'set-password-secret',
            callbackUrl: 'https://app.example.com/auth/oauth/google/callback'
          }
        }
      },
      {
        controllers: { auth: true, oauth: true, passwordReset: true },
        mutateBuilder: (builder) =>
          builder.overrideProvider(OAUTH_PLUGINS).useValue([PLUGIN]) as typeof builder
      }
    )
    app = boot.app
    repo = boot.repo
  })

  afterEach(async () => {
    await app?.close()
  })

  /** One full provider round trip: the redirect that mints the state, then the callback. */
  async function providerSignIn(): Promise<SignedIn> {
    const init = await request(app.getHttpServer()).get('/oauth/google').query({ tenantId: TENANT })
    const state = new URL(init.headers['location'] as string).searchParams.get('state') ?? ''
    const res = await request(app.getHttpServer())
      .get('/oauth/google/callback')
      .set('Cookie', `oauth_state=${state}`)
      .query({ code: 'code', state })
    expect(res.status).toBe(200)
    return res.body as SignedIn
  }

  // Scenario: an account the provider created sets a password in the session that sign-in opened.
  // Expected: the same account answers to the provider again, now says it has a password, and
  // the address and password open it too; no second account is ever made.
  it('keeps the provider link and the account id after the password is set', async () => {
    const first = await providerSignIn()
    expect(first.user.hasPassword).toBe(false)

    const set = await request(app.getHttpServer())
      .post('/password/set')
      .set('Authorization', `Bearer ${first.accessToken}`)
      .send({ newPassword: NEW_PASSWORD, refreshToken: first.refreshToken })
    expect(set.status).toBe(204)

    const again = await providerSignIn()
    expect(again.user).toMatchObject({ id: first.user.id, hasPassword: true })
    const byPassword = await request(app.getHttpServer())
      .post('/login')
      .send({ email: PROFILE.email, password: NEW_PASSWORD, tenantId: TENANT })
    expect(byPassword.status).toBe(200)
    expect((byPassword.body as SignedIn).user.id).toBe(first.user.id)
    expect(repo.users.size).toBe(1)
    expect(repo.users.get(first.user.id)).toMatchObject({
      oauthProvider: 'google',
      oauthProviderId: PROFILE.providerId
    })
  })
})
