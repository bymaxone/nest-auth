/**
 * End-to-end native sign-in: `POST /oauth/:provider/token` over real HTTP.
 *
 * The provider keys are local RSA keys, and `fetch` answers the providers' fixed JWKS URLs with
 * them, so no scenario reaches Google or Apple. Everything after the fetch is the real wiring:
 * the validation pipe, the verifier, the account resolution, the hooks and the token delivery of
 * each mode.
 *
 * @layer test
 */

import { createHash } from 'node:crypto'

import type { INestApplication } from '@nestjs/common'
import type { Redis } from 'ioredis'
import request from 'supertest'

import { BYMAX_AUTH_HOOKS } from '../../src/server/bymax-auth.constants'
import type { IAuthHooks, OAuthLoginResult } from '../../src/server/interfaces/auth-hooks.interface'
import type { BymaxAuthModuleOptions } from '../../src/server/interfaces/auth-module-options.interface'
import type { OAuthProfile } from '../../src/server/interfaces/oauth-provider.interface'
import type { SafeAuthUser } from '../../src/server/interfaces/user-repository.interface'
import type { TestSigner } from '../../src/server/__tests__/id-token-signer'
import {
  createSigner,
  jwksResponse,
  signToken,
  validClaims
} from '../../src/server/__tests__/id-token-signer'
import type { MockUserRepository } from './setup'
import { bootstrapTestApp, expectAuthError } from './setup'

const GOOGLE_JWKS = 'https://www.googleapis.com/oauth2/v3/certs'
const APPLE_JWKS = 'https://appleid.apple.com/auth/keys'
const GOOGLE_ISSUER = 'https://accounts.google.com'
const APPLE_ISSUER = 'https://appleid.apple.com'
const GOOGLE_AUDIENCE = 'ios-client.apps.googleusercontent.com'
const APPLE_AUDIENCE = 'com.example.app'
const TENANT = 'tenant-1'
const RAW_NONCE = 'raw-nonce-from-the-app'

/** The `onOAuthLogin` answer of the next sign-in, and what the hook last saw. */
interface HookState {
  current: OAuthLoginResult | null
  seen: { profile: OAuthProfile; existingUser: SafeAuthUser | null } | null
}

/** Hooks whose `onOAuthLogin` answers `state.current`. */
function hooksFor(state: HookState): IAuthHooks {
  return {
    async onOAuthLogin(profile, existingUser): Promise<OAuthLoginResult> {
      state.seen = { profile, existingUser }
      return state.current ?? { action: 'reject', reason: 'not configured' }
    }
  }
}

/**
 * The oauth block configuring both providers for ID tokens. The app brings its own nonce here, so the
 * scenarios below exercise the verifier and the account resolution; the server-issued nonce has a
 * block of its own.
 */
const OAUTH: NonNullable<BymaxAuthModuleOptions['oauth']> = {
  idTokenNonce: 'client',
  google: {
    clientId: 'web-client',
    clientSecret: 'web-secret',
    callbackUrl: 'https://app.example.com/auth/oauth/google/callback',
    idTokenAudiences: [GOOGLE_AUDIENCE]
  },
  apple: { audiences: [APPLE_AUDIENCE] }
}

/**
 * An app over both providers, its fetch answering the fixed JWKS URLs with `signer`. `null` hooks
 * leave the library's default, `NoOpAuthHooks`.
 */
async function bootApp(
  signer: TestSigner,
  overrides: Partial<BymaxAuthModuleOptions>,
  hooks: IAuthHooks | null,
  extraControllers: { invitations?: boolean } = {}
): Promise<{
  app: INestApplication
  repo: MockUserRepository
  redis: Redis
  fetchMock: jest.SpyInstance
}> {
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input)
    if (url === GOOGLE_JWKS || url === APPLE_JWKS) return jwksResponse([signer.jwk])
    throw new Error(`unexpected fetch of ${url}`)
  })
  const { app, repo, redis } = await bootstrapTestApp(
    { oauth: OAUTH, ...overrides },
    {
      controllers: { auth: true, oauth: true, ...extraControllers },
      extraModuleProviders: hooks === null ? [] : [{ provide: BYMAX_AUTH_HOOKS, useValue: hooks }]
    }
  )
  return { app, repo, redis, fetchMock }
}

/**
 * Creates a password account at an address and links it to a Google subject, as an earlier
 * sign-in would have.
 *
 * @returns The account's id.
 */
async function heldAccount(repo: MockUserRepository, email: string, sub: string): Promise<string> {
  const owner = await repo.create({
    email,
    name: 'Owner',
    passwordHash: 'hash',
    tenantId: TENANT,
    status: 'active',
    emailVerified: true
  })
  await repo.linkOAuth({ id: owner.id, tenantId: TENANT, provider: 'google', providerId: sub })
  return owner.id
}

/** A Google token for `sub`, with the address verified unless `extra` says otherwise. */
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

/** An Apple token for `sub` carrying the hash of {@link RAW_NONCE}. */
function appleToken(signer: TestSigner, sub: string, extra: Record<string, unknown> = {}): string {
  const nonce = createHash('sha256').update(RAW_NONCE).digest('hex')
  return signToken(
    signer,
    validClaims(APPLE_ISSUER, APPLE_AUDIENCE, {
      sub,
      nonce,
      email: `${sub}@example.com`,
      email_verified: 'true',
      ...extra
    })
  )
}

/** The cookie names a response sets. */
function cookieNames(res: { headers: Record<string, unknown> }): string[] {
  const header = res.headers['set-cookie']
  const list = Array.isArray(header) ? (header as string[]) : []
  return list.map((cookie) => cookie.split('=')[0] ?? '')
}

describe('native sign-in by ID token (E2E)', () => {
  const signer = createSigner('e2e-key')

  afterEach(() => {
    jest.restoreAllMocks()
  })

  describe.each(['bearer', 'cookie', 'both'] as const)('in %s mode', (mode) => {
    let app: INestApplication
    const hook: HookState = { current: { action: 'create' }, seen: null }

    beforeAll(async () => {
      ;({ app } = await bootApp(signer, { tokenDelivery: mode }, hooksFor(hook)))
    })

    afterAll(async () => {
      await app.close()
    })

    beforeEach(() => {
      // The JWKS answer is installed per app; restoreAllMocks undoes it after each test.
      jest.spyOn(globalThis, 'fetch').mockImplementation(async () => jwksResponse([signer.jwk]))
    })

    // Scenario: a Google and an Apple first sign-in in this delivery mode. Expected: 200, the
    // account created for the provider's subject, and the tokens delivered as the mode says.
    it.each([
      ['google', () => ({ idToken: googleToken(signer, `g-${mode}`), tenantId: TENANT })],
      [
        'apple',
        () => ({
          idToken: appleToken(signer, `a-${mode}`),
          nonce: RAW_NONCE,
          tenantId: TENANT,
          name: 'Apple Person'
        })
      ]
    ])('signs a %s account in', async (provider, body) => {
      const res = await request(app.getHttpServer()).post(`/oauth/${provider}/token`).send(body())

      expect(res.status).toBe(200)
      expect(res.body.user).toEqual(
        expect.objectContaining({ tenantId: TENANT, oauthProvider: provider, emailVerified: true })
      )
      const cookies = cookieNames(res)
      if (mode === 'bearer') {
        expect(res.body.accessToken).toEqual(expect.any(String))
        expect(cookies).not.toContain('access_token')
      } else {
        expect(cookies).toEqual(expect.arrayContaining(['access_token', 'refresh_token']))
        expect(res.body.accessToken === undefined).toBe(mode === 'cookie')
      }
    })
  })

  describe('account resolution', () => {
    let app: INestApplication
    let repo: MockUserRepository
    const hook: HookState = { current: null, seen: null }

    beforeAll(async () => {
      ;({ app, repo } = await bootApp(signer, {}, hooksFor(hook)))
    })

    afterAll(async () => {
      await app.close()
    })

    beforeEach(() => {
      hook.current = null
      hook.seen = null
      jest.spyOn(globalThis, 'fetch').mockImplementation(async () => jwksResponse([signer.jwk]))
    })

    const post = (provider: string, body: object) =>
      request(app.getHttpServer()).post(`/oauth/${provider}/token`).send(body)

    // Scenario: Apple's first sign-in carries the address; later ones carry none. Expected: the
    // later sign-in reaches the same account through the subject link.
    it('signs Apple in without an address through the subject link', async () => {
      hook.current = { action: 'create' }
      const first = await post('apple', {
        idToken: appleToken(signer, 'apple-linked'),
        nonce: RAW_NONCE,
        tenantId: TENANT
      })
      expect(first.status).toBe(200)
      hook.current = { action: 'link' }

      const noEmail = appleToken(signer, 'apple-linked', {
        email: undefined,
        email_verified: undefined
      })
      const again = await post('apple', { idToken: noEmail, nonce: RAW_NONCE, tenantId: TENANT })

      expect(again.status).toBe(200)
      expect(again.body.user.id).toBe(first.body.user.id)
      expect(hook.seen?.existingUser?.id).toBe(first.body.user.id)
    })

    // Scenario: an Apple first sign-in with no address. Expected: refused; nothing reaches the hook.
    it('refuses an Apple first sign-in without an address', async () => {
      hook.current = { action: 'create' }
      const idToken = appleToken(signer, 'apple-no-mail', { email: undefined })

      const res = await post('apple', { idToken, nonce: RAW_NONCE, tenantId: TENANT })

      expectAuthError(res, 'auth.oauth_failed')
      expect(hook.seen).toBeNull()
    })

    // Scenario: Apple's private relay address. Expected: an account under that address.
    it('creates an Apple account under a relay address', async () => {
      hook.current = { action: 'create' }
      const idToken = appleToken(signer, 'apple-relay', {
        email: 'abc123@privaterelay.appleid.com',
        is_private_email: 'true'
      })

      const res = await post('apple', { idToken, nonce: RAW_NONCE, tenantId: TENANT })

      expect(res.status).toBe(200)
      expect(res.body.user.email).toBe('abc123@privaterelay.appleid.com')
    })

    // Scenario: a verified address owned by a password account, for each provider. Expected:
    // the hook is offered that account and links it.
    it.each([
      ['google', (sub: string) => ({ idToken: googleToken(signer, sub), tenantId: TENANT })],
      [
        'apple',
        (sub: string) => ({ idToken: appleToken(signer, sub), nonce: RAW_NONCE, tenantId: TENANT })
      ]
    ])('offers the account of a verified %s address to link', async (provider, body) => {
      const sub = `${provider}-verified-owner`
      const owner = await repo.create({
        email: `${sub}@example.com`,
        name: 'Owner',
        passwordHash: 'hash',
        tenantId: TENANT,
        status: 'active',
        emailVerified: true
      })
      hook.current = { action: 'link' }

      const res = await post(provider, body(sub))

      expect(res.status).toBe(200)
      expect(hook.seen?.existingUser?.id).toBe(owner.id)
      expect(repo.users.get(owner.id)?.oauthProviderId).toBe(sub)
    })

    // Scenario: an unverified address owned by a password account, for each provider. Expected:
    // no account is offered, and creating over the address is refused.
    it.each([
      [
        'google',
        (sub: string) => ({
          idToken: googleToken(signer, sub, { email_verified: false }),
          tenantId: TENANT
        })
      ],
      [
        'apple',
        (sub: string) => ({
          idToken: appleToken(signer, sub, { email_verified: 'false' }),
          nonce: RAW_NONCE,
          tenantId: TENANT
        })
      ]
    ])('never links or overwrites an unverified %s address', async (provider, body) => {
      const sub = `${provider}-unverified-owner`
      await repo.create({
        email: `${sub}@example.com`,
        name: 'Owner',
        passwordHash: 'hash',
        tenantId: TENANT,
        status: 'active'
      })
      hook.current = { action: 'create' }

      const res = await post(provider, body(sub))

      // Google refuses an unverified address at verification; Apple reaches the hook with no
      // account offered, and the create collides with the existing address.
      if (provider === 'google') {
        expectAuthError(res, 'auth.oauth_failed')
      } else {
        expect(hook.seen?.existingUser).toBeNull()
        expectAuthError(res, 'auth.oauth_email_mismatch')
      }
    })

    // Scenario: the account at the address holds a Google link to another subject, and the host's
    // hook answers `link` for a Google or an Apple token at that address. Expected: 401
    // auth.oauth_failed, and the old link is kept. Why: a link replaces the account's single
    // provider slot, so it would move the account to the new subject.
    it.each([
      [
        'google',
        (sub: string, email: string) => ({
          idToken: googleToken(signer, sub, { email }),
          tenantId: TENANT
        })
      ],
      [
        'apple',
        (sub: string, email: string) => ({
          idToken: appleToken(signer, sub, { email }),
          nonce: RAW_NONCE,
          tenantId: TENANT
        })
      ]
    ])('refuses a host link of a %s token over another subject', async (provider, body) => {
      const email = `held-${provider}@example.com`
      const id = await heldAccount(repo, email, `old-${provider}`)
      hook.current = { action: 'link' }

      const res = await post(provider, body(`new-${provider}`, email))

      expectAuthError(res, 'auth.oauth_failed')
      expect(repo.users.get(id)?.oauthProvider).toBe('google')
      expect(repo.users.get(id)?.oauthProviderId).toBe(`old-${provider}`)
    })

    // Scenario: the account holds the token's own subject, and the host's hook answers `link`.
    // Expected: 200, the same link. Why: a repeat sign-in is idempotent.
    it('still signs in the account that holds the same subject on a host link', async () => {
      const email = 'held-same@example.com'
      const id = await heldAccount(repo, email, 'same-sub')
      hook.current = { action: 'link' }

      const res = await post('google', {
        idToken: googleToken(signer, 'same-sub', { email }),
        tenantId: TENANT
      })

      expect(res.status).toBe(200)
      expect(res.body.user.id).toBe(id)
      expect(repo.users.get(id)?.oauthProviderId).toBe('same-sub')
    })

    // Scenario: the linked account has a second factor. Expected: the MFA challenge, not a session.
    it('answers the MFA challenge for an account with a second factor', async () => {
      hook.current = { action: 'create' }
      const created = await post('google', {
        idToken: googleToken(signer, 'mfa-user'),
        tenantId: TENANT
      })
      const id = created.body.user.id as string
      const user = repo.users.get(id)
      if (user) repo.users.set(id, { ...user, mfaEnabled: true })
      hook.current = { action: 'link' }

      const res = await post('google', {
        idToken: googleToken(signer, 'mfa-user'),
        tenantId: TENANT
      })

      expect(res.status).toBe(200)
      expect(res.body).toEqual({ mfaRequired: true, mfaTempToken: expect.any(String) })
    })

    // Scenario: the linked account is suspended. Expected: refused with the account's status.
    it('refuses a suspended account', async () => {
      hook.current = { action: 'create' }
      const created = await post('google', {
        idToken: googleToken(signer, 'suspended-user'),
        tenantId: TENANT
      })
      const id = created.body.user.id as string
      const user = repo.users.get(id)
      if (user) repo.users.set(id, { ...user, status: 'SUSPENDED' })
      hook.current = { action: 'link' }

      const res = await post('google', {
        idToken: googleToken(signer, 'suspended-user'),
        tenantId: TENANT
      })

      expectAuthError(res, 'auth.account_suspended')
    })

    // Scenario: a token signed by another key, and an Apple token without its nonce. Expected: the
    // same 401 envelope for both.
    it('refuses a bad token with one generic answer', async () => {
      const other = createSigner('e2e-key')
      const forged = await post('google', {
        idToken: googleToken(other, 'forged'),
        tenantId: TENANT
      })
      const noNonce = await post('apple', {
        idToken: appleToken(signer, 'no-nonce'),
        tenantId: TENANT
      })

      expectAuthError(forged, 'auth.oauth_failed')
      expectAuthError(noNonce, 'auth.oauth_failed')
      expect(forged.body).toEqual(noNonce.body)
    })

    // Scenario: `nonce: null`, which the DTO admits because `@IsOptional()` skips `null`. Expected:
    // Apple refuses it with the generic 401, and Google reads it as no nonce and signs in; never 500.
    it('reads a null nonce as no nonce', async () => {
      hook.current = { action: 'create' }
      const apple = await post('apple', {
        idToken: appleToken(signer, 'null-nonce'),
        nonce: null,
        tenantId: TENANT
      })
      const google = await post('google', {
        idToken: googleToken(signer, 'g-null-nonce', { nonce: RAW_NONCE }),
        nonce: null,
        tenantId: TENANT
      })

      expectAuthError(apple, 'auth.oauth_failed')
      expect(google.status).toBe(200)
      expect(google.body.user).toEqual(expect.objectContaining({ oauthProvider: 'google' }))
    })

    // Scenario: a provider not configured for ID tokens. Expected: the same 401.
    it('refuses an unknown provider', async () => {
      const res = await post('github', { idToken: googleToken(signer, 'any'), tenantId: TENANT })

      expectAuthError(res, 'auth.oauth_failed')
    })
  })

  describe('with the default hooks', () => {
    let app: INestApplication
    let repo: MockUserRepository

    beforeAll(async () => {
      ;({ app, repo } = await bootApp(signer, {}, null))
    })

    afterAll(async () => {
      await app.close()
    })

    beforeEach(() => {
      jest.spyOn(globalThis, 'fetch').mockImplementation(async () => jwksResponse([signer.jwk]))
    })

    const post = (provider: string, body: object) =>
      request(app.getHttpServer()).post(`/oauth/${provider}/token`).send(body)
    const apple = (sub: string, extra: Record<string, unknown> = {}) =>
      post('apple', { idToken: appleToken(signer, sub, extra), nonce: RAW_NONCE, tenantId: TENANT })
    const NO_EMAIL = { email: undefined, email_verified: undefined }

    // Row 1. Scenario: Apple's first sign-in carries the address and creates the account; the next
    // carries none. Expected: the default hook keeps the subject link and signs the same account in.
    it('signs a linked Apple account in without an address', async () => {
      const first = await apple('default-linked')
      expect(first.status).toBe(200)

      const again = await apple('default-linked', NO_EMAIL)

      expect(again.status).toBe(200)
      expect(again.body.user.id).toBe(first.body.user.id)
    })

    // Row 2. Scenario: an Apple first sign-in without an address. Expected: refused, and no account
    // is created for the subject.
    it('never creates an account from an Apple token without an address', async () => {
      const res = await apple('default-no-mail', NO_EMAIL)

      expectAuthError(res, 'auth.oauth_failed')
      const created = [...repo.users.values()].filter(
        (u) => u.oauthProviderId === 'default-no-mail'
      )
      expect(created).toEqual([])
    })

    // Row 3. Scenario: a subject linked to one account signs in with a token whose verified address
    // belongs to another account. Expected: refused; neither account is switched or relinked.
    it('never switches a linked subject to the account at its new address', async () => {
      const first = await apple('default-switch')
      expect(first.status).toBe(200)
      const other = await repo.create({
        email: 'someone-else@example.com',
        name: 'Other',
        passwordHash: 'hash',
        tenantId: TENANT,
        status: 'active'
      })

      const res = await apple('default-switch', { email: 'someone-else@example.com' })

      expectAuthError(res, 'auth.oauth_failed')
      expect(repo.users.get(other.id)?.oauthProviderId ?? null).toBeNull()
      expect(repo.users.get(first.body.user.id as string)?.email).toBe('default-switch@example.com')
    })

    // Row 5. Scenario: a password account owns a verified address, and a Google token for a new
    // subject carries it. Expected: 401 auth.oauth_failed, and the account gains no link. Why: the
    // default never links by address.
    it('never links a password account by its verified address', async () => {
      const owner = await repo.create({
        email: 'default-password@example.com',
        name: 'Owner',
        passwordHash: 'hash',
        tenantId: TENANT,
        status: 'active',
        emailVerified: true
      })

      const res = await post('google', {
        idToken: googleToken(signer, 'default-password-new', {
          email: 'default-password@example.com'
        }),
        tenantId: TENANT
      })

      expectAuthError(res, 'auth.oauth_failed')
      expect(repo.users.get(owner.id)?.oauthProviderId ?? null).toBeNull()
    })

    // Row 5, the overwrite. Scenario: the account at the address holds a Google link to `old-sub`,
    // and a Google token for a new subject carries the address. Expected: refused, `old-sub` kept.
    it('never moves a Google link to a new subject at the same address', async () => {
      const id = await heldAccount(repo, 'default-held@example.com', 'default-old-sub')

      const res = await post('google', {
        idToken: googleToken(signer, 'default-new-sub', { email: 'default-held@example.com' }),
        tenantId: TENANT
      })

      expectAuthError(res, 'auth.oauth_failed')
      expect(repo.users.get(id)?.oauthProviderId).toBe('default-old-sub')
    })

    // Row 4. Scenario: a linked Apple account is suspended, and its token carries no address.
    // Expected: the hook keeps the link and the status check refuses the account.
    it('refuses a suspended linked account after the default hook keeps its link', async () => {
      const first = await apple('default-suspended')
      const id = first.body.user.id as string
      const user = repo.users.get(id)
      if (user) repo.users.set(id, { ...user, status: 'SUSPENDED' })

      const res = await apple('default-suspended', NO_EMAIL)

      expectAuthError(res, 'auth.account_suspended')
    })
  })

  describe('a refused link', () => {
    let app: INestApplication
    let repo: MockUserRepository
    let redis: Redis
    const hook: HookState = { current: { action: 'link' }, seen: null }

    beforeAll(async () => {
      ;({ app, repo, redis } = await bootApp(signer, { tokenDelivery: 'both' }, hooksFor(hook)))
    })

    afterAll(async () => {
      await app.close()
    })

    beforeEach(() => {
      jest.spyOn(globalThis, 'fetch').mockImplementation(async () => jwksResponse([signer.jwk]))
    })

    const google = (sub: string, email: string) =>
      request(app.getHttpServer())
        .post('/oauth/google/token')
        .send({ idToken: googleToken(signer, sub, { email }), tenantId: TENANT })

    // Scenario: the host's hook answers `link` over an account that holds another subject, in a
    // mode that delivers cookies. Expected: 401, no Set-Cookie, and no refresh session or session
    // index written in Redis; then the holder of the subject signs in and gets both, which shows
    // the assertions can see a session. Why: a refusal must leave nothing a client could use.
    it('sets no cookie and writes no session', async () => {
      await heldAccount(repo, 'refused@example.com', 'refused-old')

      const refused = await google('refused-new', 'refused@example.com')

      expectAuthError(refused, 'auth.oauth_failed')
      expect(refused.headers['set-cookie']).toBeUndefined()
      expect(await redis.keys('*rt:*')).toEqual([])
      expect(await redis.keys('*sess:*')).toEqual([])

      const holder = await google('refused-old', 'refused@example.com')

      expect(holder.status).toBe(200)
      expect(cookieNames(holder)).toEqual(expect.arrayContaining(['access_token', 'refresh_token']))
      expect(await redis.keys('*rt:*')).not.toEqual([])
    })
  })

  describe('an account that never verified its address', () => {
    let hostApp: INestApplication
    let hostRepo: MockUserRepository
    let hostRedis: Redis
    let defaultApp: INestApplication
    let defaultRepo: MockUserRepository
    const hook: HookState = { current: { action: 'link' }, seen: null }

    beforeAll(async () => {
      const delivery = { tokenDelivery: 'both' } as const
      ;({
        app: hostApp,
        repo: hostRepo,
        redis: hostRedis
      } = await bootApp(signer, delivery, hooksFor(hook)))
      ;({ app: defaultApp, repo: defaultRepo } = await bootApp(signer, delivery, null))
    })

    afterAll(async () => {
      await hostApp.close()
      await defaultApp.close()
    })

    beforeEach(() => {
      jest.spyOn(globalThis, 'fetch').mockImplementation(async () => jwksResponse([signer.jwk]))
    })

    const google = (app: INestApplication, email: string) =>
      request(app.getHttpServer())
        .post('/oauth/google/token')
        .send({ idToken: googleToken(signer, 'hijack-sub', { email }), tenantId: TENANT })
    const owner = (repo: MockUserRepository, email: string, emailVerified: boolean) =>
      repo.create({ email, name: 'Owner', passwordHash: 'hash', tenantId: TENANT, emailVerified })

    // Scenario: someone registered the address with a password and never verified it; its owner then
    // signs in with Google, and the host's hook would link. Expected: the same 401 and body as the
    // default's refusal of a verified account found by its address, no cookie, no refresh session
    // or session index, and the account unchanged. Why: a pre-registered account must not take
    // over the provider identity, and the answer must not tell the two cases apart.
    it('is never offered, and the refusal matches every other', async () => {
      const victim = await owner(hostRepo, 'preclaimed@example.com', false)
      const before = { ...hostRepo.users.get(victim.id) }
      await owner(defaultRepo, 'linked-by-address@example.com', true)

      const withheld = await google(hostApp, 'preclaimed@example.com')
      const baseline = await google(defaultApp, 'linked-by-address@example.com')

      expectAuthError(withheld, 'auth.oauth_failed')
      expect(withheld.status).toBe(baseline.status)
      expect(withheld.body).toEqual(baseline.body)
      expect(hook.seen).toBeNull()
      expect(withheld.headers['set-cookie']).toBeUndefined()
      expect(await hostRedis.keys('*rt:*')).toEqual([])
      expect(await hostRedis.keys('*sess:*')).toEqual([])
      expect(hostRepo.users.get(victim.id)).toEqual(before)
    })
  })

  describe('failures around the sign-in', () => {
    // Scenario: the host's hooks do not implement `onOAuthLogin`. Expected: a first sign-in is
    // refused.
    it('refuses a first sign-in without the hook', async () => {
      const { app } = await bootApp(signer, {}, {})
      try {
        const res = await request(app.getHttpServer())
          .post('/oauth/google/token')
          .send({ idToken: googleToken(signer, 'no-hook'), tenantId: TENANT })

        expectAuthError(res, 'auth.oauth_failed')
      } finally {
        await app.close()
      }
    })

    // Scenario: the hook creates an account while registration is by invitation only, and the
    // sign-in carries no invitation. Expected: 403 auth.registration_closed, and no account.
    it('refuses to create an account while registration is closed', async () => {
      const { app, repo } = await bootApp(
        signer,
        { registration: 'invitation-only', invitations: { enabled: true } },
        hooksFor({ current: { action: 'create' }, seen: null }),
        { invitations: true }
      )
      try {
        const res = await request(app.getHttpServer())
          .post('/oauth/google/token')
          .send({ idToken: googleToken(signer, 'closed-registration'), tenantId: TENANT })

        expectAuthError(res, 'auth.registration_closed')
        expect(
          await repo.findByEmail({ email: 'closed-registration@example.com', tenantId: TENANT })
        ).toBeNull()
      } finally {
        await app.close()
      }
    })

    // Scenario: the provider's JWKS endpoint fails. Expected: 503, not a refusal of the token.
    it('answers 503 when the provider keys cannot be fetched', async () => {
      const { app, fetchMock } = await bootApp(signer, {}, hooksFor({ current: null, seen: null }))
      fetchMock.mockImplementation(async () => new Response('down', { status: 500 }))
      try {
        const res = await request(app.getHttpServer())
          .post('/oauth/google/token')
          .send({ idToken: googleToken(signer, 'jwks-down'), tenantId: TENANT })

        expectAuthError(res, 'auth.service_unavailable')
      } finally {
        await app.close()
      }
    })
  })
})
