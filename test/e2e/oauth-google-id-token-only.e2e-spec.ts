/**
 * End-to-end Google sign-in by ID token alone: `oauth.google` holds only `idTokenAudiences`, with no client
 * secret and no callback. The ID-token routes work and the browser redirect flow does not exist.
 *
 * @layer test
 */

import type { INestApplication } from '@nestjs/common'
import type { Redis } from 'ioredis'
import request from 'supertest'

import {
  createSigner,
  jwksResponse,
  signToken,
  validClaims
} from '../../src/server/__tests__/id-token-signer'
import { bootstrapTestApp, expectAuthError } from './setup'

const GOOGLE_ISSUER = 'https://accounts.google.com'
const GOOGLE_AUDIENCE = 'ios-client.apps.googleusercontent.com'
const TENANT = 'tenant-1'

describe('Google by ID token alone (E2E)', () => {
  const signer = createSigner('e2e-key')

  afterEach(() => {
    jest.restoreAllMocks()
  })

  describe.each(['bearer', 'cookie', 'both'] as const)('in %s mode', (mode) => {
    let app: INestApplication
    let redis: Redis

    beforeAll(async () => {
      ;({ app, redis } = await bootstrapTestApp(
        {
          tokenDelivery: mode,
          oauth: { google: { idTokenAudiences: [GOOGLE_AUDIENCE] } }
        },
        { controllers: { auth: true, oauth: true, capabilities: true } }
      ))
    })

    afterAll(async () => {
      await app.close()
    })

    beforeEach(() => {
      jest.spyOn(globalThis, 'fetch').mockImplementation(async () => jwksResponse([signer.jwk]))
    })

    // Scenario: the app asks for a nonce, then signs in with a token carrying it. Expected: 200 and a user, in each
    // delivery mode. Why: a backend whose only client is a native app has no redirect credentials to give.
    it('mints a nonce and signs a Google account in', async () => {
      const minted = await request(app.getHttpServer())
        .post('/oauth/google/nonce')
        .send({ tenantId: TENANT })
      expect(minted.status).toBe(200)

      const idToken = signToken(
        signer,
        validClaims(GOOGLE_ISSUER, GOOGLE_AUDIENCE, {
          sub: `g-${mode}`,
          email: `g-${mode}@example.com`,
          email_verified: true,
          nonce: minted.body.nonce as string
        })
      )
      const res = await request(app.getHttpServer())
        .post('/oauth/google/token')
        .send({ idToken, nonce: minted.body.nonce, tenantId: TENANT })

      expect(res.status).toBe(200)
      expect(res.body.user.email).toBe(`g-${mode}@example.com`)
    })

    // Scenario: a front end reads what the backend offers. Expected: Google by ID token and not by redirect.
    it('lists Google under idTokenProviders and not under redirectProviders', async () => {
      const res = await request(app.getHttpServer()).get('/capabilities')

      expect(res.status).toBe(200)
      expect(res.body.oauth.idTokenProviders).toEqual(['google'])
      expect(res.body.oauth.redirectProviders).toEqual([])
    })

    // Scenario: the browser flow on a backend with no redirect credentials. Expected: the answer of any provider
    // that is not configured, no state cookie planted and no state stored. Why: the product does not offer it.
    it.each([
      ['the start', '/oauth/google', { tenantId: TENANT }],
      ['the callback', '/oauth/google/callback', { code: 'c', state: 's' }]
    ])('answers %s as an unconfigured provider and stores no state', async (_name, url, query) => {
      const res = await request(app.getHttpServer()).get(url).query(query)

      expectAuthError(res, 'auth.oauth_failed')
      expect(res.headers['set-cookie']).toBeUndefined()
      expect(await redis.keys('*os:*')).toEqual([])
    })
  })

  // Scenario: the same read of the key space after a start, with the three credentials configured. Expected: one
  // state key. Why: it proves the `*os:*` read above can find a stored state, so its empty answer means none.
  describe('the state read, with the three credentials', () => {
    let app: INestApplication
    let redis: Redis

    beforeAll(async () => {
      ;({ app, redis } = await bootstrapTestApp(
        {
          tokenDelivery: 'cookie',
          oauth: {
            google: {
              clientId: 'web-client',
              clientSecret: 'web-secret',
              callbackUrl: 'https://app.example.com/auth/oauth/google/callback'
            }
          }
        },
        { controllers: { auth: true, oauth: true } }
      ))
    })

    afterAll(async () => {
      await app.close()
    })

    it('finds the state a start stores', async () => {
      const res = await request(app.getHttpServer())
        .get('/oauth/google')
        .query({ tenantId: TENANT })

      expect(res.status).toBe(302)
      expect(await redis.keys('*os:*')).toHaveLength(1)
    })
  })

  describe('with errorRedirectUrl', () => {
    let app: INestApplication

    beforeAll(async () => {
      ;({ app } = await bootstrapTestApp(
        {
          tokenDelivery: 'cookie',
          oauth: {
            errorRedirectUrl: '/auth/error',
            google: { idTokenAudiences: [GOOGLE_AUDIENCE] }
          }
        },
        { controllers: { auth: true, oauth: true } }
      ))
    })

    afterAll(async () => {
      await app.close()
    })

    // Scenario: the callback of a provider with no redirect plugin, with an error page configured. Expected: what any
    // unconfigured provider does.
    it('answers the callback as any unconfigured provider does', async () => {
      const res = await request(app.getHttpServer())
        .get('/oauth/google/callback')
        .query({ code: 'c', state: 's' })

      expect(res.status).toBe(302)
      expect(res.headers['location']).toBe('/auth/error?error=oauth_failed')
    })
  })
})
