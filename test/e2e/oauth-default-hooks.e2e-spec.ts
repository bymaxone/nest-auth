/**
 * End-to-end OAuth redirect flow with the default hooks (no host `onOAuthLogin`): the default hook
 * decides, and an address never selects, creates or switches an account. Kept apart from
 * `oauth-flow.e2e-spec.ts`, which is frozen on the file-length baseline.
 */

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import type {
  OAuthProfile,
  OAuthProviderPlugin
} from '../../src/server/interfaces/oauth-provider.interface'
import { OAUTH_PLUGINS } from '../../src/server/oauth/oauth.constants'
import type { MockUserRepository } from './setup'
import { bootstrapTestApp, expectAuthError } from './setup'

const MOCK_PROFILE: OAuthProfile = {
  provider: 'google',
  providerId: 'google_user_123',
  email: 'oauth@example.com',
  name: 'OAuth User',
  emailVerified: true
}

function createMockGooglePlugin(): OAuthProviderPlugin {
  return {
    name: 'google',
    authorizeUrl: jest.fn(
      (state: string, _codeChallenge?: string): string =>
        `https://example.com/oauth/google?state=${state}`
    ),
    exchangeCode: jest.fn(
      async (
        _code: string,
        _codeVerifier?: string
      ): Promise<{ access_token: string; token_type: string }> => ({
        access_token: 'mock_access_token',
        token_type: 'Bearer'
      })
    ),
    fetchProfile: jest.fn(async (_accessToken: string): Promise<OAuthProfile> => MOCK_PROFILE)
  }
}

/** Reads the `state` query parameter the mock plugin put in the authorize URL. */
function extractStateFromLocation(location: string | undefined): string {
  if (!location) throw new Error('Location header missing on OAuth initiation response')
  const state = new URL(location).searchParams.get('state')
  if (!state) throw new Error(`No state query param in Location header: ${location}`)
  return state
}

/** The `Cookie` header a browser sends back on the callback; supertest keeps no jar. */
function stateCookie(state: string): string {
  return `oauth_state=${state}`
}

describe('with the default hooks', () => {
  let app: INestApplication
  let repo: MockUserRepository
  let plugin: OAuthProviderPlugin

  beforeAll(async () => {
    plugin = createMockGooglePlugin()
    const bootstrap = await bootstrapTestApp(
      {
        oauth: {
          google: {
            clientId: 'default-hooks-client',
            clientSecret: 'default-hooks-secret',
            callbackUrl: 'https://app.example.com/auth/oauth/google/callback'
          }
        }
      },
      {
        controllers: { auth: true, oauth: true },
        mutateBuilder: (builder) =>
          builder.overrideProvider(OAUTH_PLUGINS).useValue([plugin]) as typeof builder
      }
    )
    app = bootstrap.app
    repo = bootstrap.repo
  })

  afterAll(async () => {
    await app.close()
  })

  /** Runs one redirect sign-in whose provider answers `profile`. */
  async function signIn(profile: Partial<OAuthProfile>): Promise<request.Response> {
    ;(plugin.fetchProfile as jest.Mock).mockResolvedValueOnce({ ...MOCK_PROFILE, ...profile })
    const initiate = await request(app.getHttpServer())
      .get('/oauth/google')
      .query({ tenantId: 'tenant-1' })
    const state = extractStateFromLocation(initiate.headers['location'] as string | undefined)
    return request(app.getHttpServer())
      .get('/oauth/google/callback')
      .set('Cookie', stateCookie(state))
      .query({ code: 'default-code', state })
  }

  // Row 1, redirect flow. Scenario: a linked subject whose provider profile carries an empty
  // address. Expected: refused as before; a redirect profile always carries an email claim, so the
  // default hook never treats it as absent.
  it('refuses a linked subject whose profile has an empty address', async () => {
    const first = await signIn({
      providerId: 'redirect-empty',
      email: 'redirect-empty@example.com'
    })
    expect(first.status).toBe(200)

    const res = await signIn({ providerId: 'redirect-empty', email: '' })

    expectAuthError(res, 'auth.oauth_failed')
  })

  // Row 2, redirect flow. Scenario: an unlinked subject whose profile has an empty address.
  // Expected: refused, and nothing is created.
  it('never creates an account from a profile without an address', async () => {
    const res = await signIn({ providerId: 'redirect-no-mail', email: '' })

    expectAuthError(res, 'auth.oauth_failed')
    const created = [...repo.users.values()].filter((u) => u.oauthProviderId === 'redirect-no-mail')
    expect(created).toEqual([])
  })

  // Row 3, redirect flow. Scenario: a linked subject whose profile now carries the address of
  // another account. Expected: refused; neither account is switched or relinked.
  it('never switches a linked subject to the account at its new address', async () => {
    const first = await signIn({
      providerId: 'redirect-switch',
      email: 'redirect-switch@example.com'
    })
    expect(first.status).toBe(200)
    const other = await repo.create({
      email: 'redirect-other@example.com',
      name: 'Other',
      passwordHash: 'hash',
      tenantId: 'tenant-1',
      status: 'active'
    })

    const res = await signIn({
      providerId: 'redirect-switch',
      email: 'redirect-other@example.com'
    })

    expectAuthError(res, 'auth.oauth_failed')
    expect(repo.users.get(other.id)?.oauthProviderId ?? null).toBeNull()
    expect(repo.users.get(first.body.user.id as string)?.email).toBe('redirect-switch@example.com')
  })

  // Row 4, redirect flow. Scenario: a linked account is suspended. Expected: the default hook keeps
  // the link and the status check refuses the account.
  it('refuses a suspended linked account after the default hook keeps its link', async () => {
    const profile = { providerId: 'redirect-suspended', email: 'redirect-suspended@example.com' }
    const first = await signIn(profile)
    const id = first.body.user.id as string
    const user = repo.users.get(id)
    if (user) repo.users.set(id, { ...user, status: 'SUSPENDED' })

    const res = await signIn(profile)

    expectAuthError(res, 'auth.account_suspended')
  })
})
