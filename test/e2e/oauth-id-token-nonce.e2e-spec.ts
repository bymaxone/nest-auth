/**
 * End-to-end server-issued nonce of a native sign-in: `POST /oauth/:provider/nonce` mints it and
 * `POST /oauth/:provider/token` spends it, over real HTTP and the in-memory Redis double.
 *
 * The provider keys are local RSA keys and `fetch` answers the providers' fixed JWKS URLs with them,
 * so no scenario reaches Google or Apple.
 *
 * @layer test
 */

import { createHash } from 'node:crypto'

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import {
  createSigner,
  jwksResponse,
  signToken,
  validClaims
} from '../../src/server/__tests__/id-token-signer'
import type { TestSigner } from '../../src/server/__tests__/id-token-signer'
import { bootstrapTestApp, expectAuthError } from './setup'

const GOOGLE_ISSUER = 'https://accounts.google.com'
const APPLE_ISSUER = 'https://appleid.apple.com'
const GOOGLE_AUDIENCE = 'ios-client.apps.googleusercontent.com'
const APPLE_AUDIENCE = 'com.example.app'
const TENANT = 'tenant-1'

/** An app over both providers in the default `'server'` nonce mode, with the default hooks. */
async function bootApp(): Promise<INestApplication> {
  const { app } = await bootstrapTestApp(
    {
      oauth: {
        google: {
          clientId: 'web-client',
          clientSecret: 'web-secret',
          callbackUrl: 'https://app.example.com/auth/oauth/google/callback',
          idTokenAudiences: [GOOGLE_AUDIENCE]
        },
        apple: { audiences: [APPLE_AUDIENCE] }
      }
    },
    { controllers: { auth: true, oauth: true } }
  )
  return app
}

/** A Google token for `sub`, carrying `extra` claims. */
function googleToken(signer: TestSigner, sub: string, extra: Record<string, unknown> = {}): string {
  return signToken(
    signer,
    validClaims(GOOGLE_ISSUER, GOOGLE_AUDIENCE, {
      sub,
      email: `${sub}@example.com`,
      email_verified: true,
      name: 'Google Person',
      ...extra
    })
  )
}

/** An Apple token for `sub`, carrying `extra` claims. */
function appleToken(signer: TestSigner, sub: string, extra: Record<string, unknown> = {}): string {
  return signToken(
    signer,
    validClaims(APPLE_ISSUER, APPLE_AUDIENCE, {
      sub,
      email: `${sub}@example.com`,
      email_verified: 'true',
      ...extra
    })
  )
}

describe('server-issued nonce of a native sign-in (E2E)', () => {
  const signer = createSigner('e2e-key')

  let app: INestApplication

  beforeAll(async () => {
    app = await bootApp()
  })

  afterAll(async () => {
    await app.close()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  beforeEach(() => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => jwksResponse([signer.jwk]))
  })

  const mint = async (provider: string): Promise<string> => {
    const res = await request(app.getHttpServer())
      .post(`/oauth/${provider}/nonce`)
      .send({ tenantId: TENANT })
    expect(res.status).toBe(200)
    expect(res.body.expiresIn).toBe(600)
    return res.body.nonce as string
  }
  const signIn = (provider: string, idToken: string, nonce?: string) =>
    request(app.getHttpServer())
      .post(`/oauth/${provider}/token`)
      .send({ idToken, nonce, tenantId: TENANT })
  const hashed = (nonce: string): string => createHash('sha256').update(nonce).digest('hex')

  // Scenario: a nonce minted by the server, carried by the Apple token as its hash and by Google's
  // as itself. Expected: both sign in, and the same nonce cannot sign in again.
  it.each([
    ['apple', (nonce: string) => appleToken(signer, 'srv-apple', { nonce: hashed(nonce) })],
    ['google', (nonce: string) => googleToken(signer, 'srv-google', { nonce })]
  ])('signs a %s account in once with a nonce the server issued', async (provider, token) => {
    const nonce = await mint(provider)
    const idToken = token(nonce)

    expect((await signIn(provider, idToken, nonce)).status).toBe(200)
    expectAuthError(await signIn(provider, idToken, nonce), 'auth.oauth_failed')
  })

  // Scenario: a nonce the server never issued, a missing nonce, and a nonce minted for the other
  // provider. Expected: the same 401, and the token is never accepted.
  it('refuses a nonce the server did not issue for this provider', async () => {
    const issuedForGoogle = await mint('google')
    const unknown = await signIn('apple', appleToken(signer, 's1', { nonce: hashed('x') }), 'x')
    const missing = await signIn('apple', appleToken(signer, 's2'))
    const crossed = await signIn(
      'apple',
      appleToken(signer, 's3', { nonce: hashed(issuedForGoogle) }),
      issuedForGoogle
    )

    expectAuthError(unknown, 'auth.oauth_failed')
    expectAuthError(missing, 'auth.oauth_failed')
    expectAuthError(crossed, 'auth.oauth_failed')
  })

  // Scenario: a token whose nonce claim is not the issued nonce. Expected: refused without spending
  // the nonce, so the app can still sign in with its real token.
  it('leaves the nonce unspent when the token carries another claim', async () => {
    const nonce = await mint('apple')

    const forged = await signIn(
      'apple',
      appleToken(signer, 's4', { nonce: hashed('other') }),
      nonce
    )
    const real = await signIn('apple', appleToken(signer, 's5', { nonce: hashed(nonce) }), nonce)

    expectAuthError(forged, 'auth.oauth_failed')
    expect(real.status).toBe(200)
  })

  // Scenario: a mint for a provider that is not configured for ID tokens. Expected: the same 401.
  it('refuses to mint for an unknown provider', async () => {
    const res = await request(app.getHttpServer()).post('/oauth/github/nonce').send({})

    expectAuthError(res, 'auth.oauth_failed')
  })
})
