/**
 * End-to-end central OAuth callback: the flow starts on an application host, the provider returns to one
 * central host that holds no session, and the browser is sent back to the host it started on to be signed in.
 *
 * Every row drives the real routes of a bootstrapped application; only the provider plugin is replaced.
 *
 * @layer Test
 */

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import {
  BYMAX_AUTH_EVENT_REPOSITORY,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import { sha256 } from '../../src/server/crypto/secure-token'
import type { IMembershipRepository } from '../../src/server/interfaces/membership-repository.interface'
import type { IAuthHooks, OAuthLoginResult } from '../../src/server/interfaces/auth-hooks.interface'
import type {
  OAuthProfile,
  OAuthProviderPlugin
} from '../../src/server/interfaces/oauth-provider.interface'
import { OAUTH_PLUGINS } from '../../src/server/oauth/oauth.constants'
import type { BootstrappedTestApp } from './setup'
import { bootstrapTestApp, expectAuthError } from './setup'
import { memoryRepositories } from './workspace-memory-repositories'

const APP = 'app.example.com'
const OTHER = 'other.example.com'
const CENTRAL = 'auth.example.com'
const PROFILE: OAuthProfile = {
  provider: 'google',
  providerId: 'g-central-1',
  email: 'central@example.com',
  name: 'Central',
  emailVerified: true
}

interface Fixture extends BootstrappedTestApp {
  hook: { current: OAuthLoginResult }
  plugin: OAuthProviderPlugin
}

async function boot(
  central: Record<string, unknown> | null = {},
  extra: Record<string, unknown> = {},
  oauthExtra: Record<string, unknown> = {}
): Promise<Fixture> {
  const hook = { current: { action: 'create' } as OAuthLoginResult }
  const hooks: IAuthHooks = { onOAuthLogin: async () => hook.current }
  const plugin: OAuthProviderPlugin = {
    name: 'google',
    authorizeUrl: (state: string) => `https://idp.example.com/a?state=${state}`,
    exchangeCode: async () => ({ access_token: 'at', token_type: 'Bearer' }),
    fetchProfile: async () => PROFILE
  }
  const booted = await bootstrapTestApp(
    {
      tokenDelivery: 'cookie',
      oauth: {
        google: {
          clientId: 'id',
          clientSecret: 'secret',
          callbackUrl: `https://${CENTRAL}/auth/oauth/google/callback`
        },
        ...(central === null
          ? {}
          : { centralCallback: { enabled: true, allowedHosts: [APP, OTHER], ...central } }),
        ...oauthExtra
      },
      ...extra
    },
    {
      controllers: { auth: true, mfa: true, sessions: true, oauth: true },
      extraModuleProviders: [{ provide: BYMAX_AUTH_HOOKS, useValue: hooks }],
      mutateBuilder: (builder) => builder.overrideProvider(OAUTH_PLUGINS).useValue([plugin])
    }
  )
  return { ...booted, hook, plugin }
}

/** The Redis key the library writes `kind:hash` under, with the namespace of this bootstrap. */
function keyOf(f: Fixture, kind: 'os' | 'oh', hash: string): string {
  return `${f.app.get<{ redisNamespace: string }>(BYMAX_AUTH_OPTIONS).redisNamespace}:${kind}:${hash}`
}

function stateOf(location: string | undefined): string {
  return new URL(String(location)).searchParams.get('state') ?? ''
}

function cookieValue(setCookie: string | string[] | undefined, name: string): string | undefined {
  const list = Array.isArray(setCookie) ? setCookie : setCookie === undefined ? [] : [setCookie]
  return list
    .find((c) => c.startsWith(`${name}=`))
    ?.split(';')[0]
    ?.split('=')[1]
}

/** Starts a flow on `host`: the state, and the cookie the browser keeps for that host. */
async function start(
  app: INestApplication,
  host = APP
): Promise<{ state: string; cookie: string }> {
  const res = await request(app.getHttpServer())
    .get('/oauth/google')
    .query({ tenantId: 'tenant-1' })
    .set('Host', host)
  expect(res.status).toBe(302)
  const state = stateOf(res.headers['location'])
  expect(cookieValue(res.headers['set-cookie'], 'oauth_state')).toBe(state)
  return { state, cookie: `oauth_state=${state}` }
}

function callback(app: INestApplication, state: string, query: Record<string, string> = {}) {
  return request(app.getHttpServer())
    .get('/oauth/google/callback')
    .query({ code: 'c', state, ...query })
    .set('Host', CENTRAL)
}

function handoff(app: INestApplication, code: string, host = APP, cookie?: string) {
  const req = request(app.getHttpServer()).get('/oauth/handoff').query({ code }).set('Host', host)
  return cookie === undefined ? req : req.set('Cookie', cookie)
}

function codeFrom(location: string | undefined): string {
  return new URL(String(location), 'http://x').searchParams.get('code') ?? ''
}

/** Asserts the redirect is exactly `http://<host>/auth/oauth/handoff?code=<64 hex>` and carries nothing else. */
function expectHandoffLocation(location: unknown, host: string): void {
  const url = new URL(String(location))
  expect(url.origin).toBe(`http://${host}`)
  expect(url.pathname).toBe('/auth/oauth/handoff')
  expect([...url.searchParams.keys()]).toEqual(['code'])
  expect(url.searchParams.get('code')).toMatch(/^[0-9a-f]{64}$/)
  expect(url.hash).toBe('')
}

/** Runs the flow up to the handoff code. */
async function mint(app: INestApplication, host = APP): Promise<{ code: string; cookie: string }> {
  const { state, cookie } = await start(app, host)
  const res = await callback(app, state)
  expect(res.status).toBe(302)
  return { code: codeFrom(res.headers['location']), cookie }
}

/** Signs the account in once, then gives it a second factor, so the next sign-in meets the challenge. */
async function turnOnSecondFactor(f: Fixture): Promise<void> {
  const first = await mint(f.app)
  await handoff(f.app, first.code, APP, first.cookie)
  const user = await f.repo.findByEmail({ email: PROFILE.email, tenantId: 'tenant-1' })
  await f.repo.updateMfa({
    id: (user as { id: string }).id,
    tenantId: 'tenant-1',
    data: { mfaEnabled: true, mfaSecret: 'x', mfaRecoveryCodes: [] }
  })
  f.hook.current = { action: 'link' }
}

/** The headers the handoff answers carry whatever the outcome. */
/** The cookies a signed-in handoff sets for the session. */
const SESSION_COOKIES = ['access_token', 'refresh_token', 'has_session'] as const

function expectHandoffHeaders(res: { headers: Record<string, unknown> }): void {
  expect(res.headers['cache-control']).toBe('no-store')
  expect(res.headers['referrer-policy']).toBe('no-referrer')
}

/** The `name=value` pairs of a response, as one `Cookie` header. */
function jarOf(setCookie: string | string[] | undefined): string {
  return [setCookie ?? []]
    .flat()
    .map((c) => c.split(';')[0])
    .join('; ')
}

describe('central OAuth callback (E2E)', () => {
  let f: Fixture

  afterEach(async () => {
    await f?.app.close()
  })

  describe('starting a flow', () => {
    it('answers on an allowed host and records that host in the state', async () => {
      f = await boot()
      const { state } = await start(f.app)
      const stored = JSON.parse(
        (await f.redis.get(keyOf(f, 'os', sha256(state)))) as string
      ) as object
      expect(stored).toMatchObject({ originHost: `http://${APP}` })
    })

    it('refuses a host the list does not allow, with no cookie and no redirect', async () => {
      f = await boot()
      const res = await request(f.app.getHttpServer())
        .get('/oauth/google')
        .query({ tenantId: 'tenant-1' })
        .set('Host', 'evil.example.net')
      expectAuthError(res, 'auth.oauth_origin_not_allowed')
      expect(res.headers['set-cookie']).toBeUndefined()
      expect(res.headers['location']).toBeUndefined()
    })

    it('refuses a forged forwarded host that no proxy setting vouches for', async () => {
      f = await boot()
      const res = await request(f.app.getHttpServer())
        .get('/oauth/google')
        .query({ tenantId: 'tenant-1' })
        .set('Host', 'evil.example.net')
        .set('X-Forwarded-Host', APP)
      expectAuthError(res, 'auth.oauth_origin_not_allowed')
    })

    it('refuses an http request against an entry that names port 443', async () => {
      f = await boot({ allowedHosts: [`${APP}:443`] })
      const res = await request(f.app.getHttpServer())
        .get('/oauth/google')
        .query({ tenantId: 'tenant-1' })
        .set('Host', APP)
      expectAuthError(res, 'auth.oauth_origin_not_allowed')
    })

    it('does not let a forged X-Forwarded-Proto make an http request an https one', async () => {
      f = await boot({ allowedHosts: [`${APP}:443`] })
      const res = await request(f.app.getHttpServer())
        .get('/oauth/google')
        .query({ tenantId: 'tenant-1' })
        .set('Host', APP)
        .set('X-Forwarded-Proto', 'https')
      expectAuthError(res, 'auth.oauth_origin_not_allowed')
    })

    it('treats an isAllowedHost answer that is not exactly true as a refusal', async () => {
      for (const answer of [() => 1, () => 'yes', () => Promise.resolve({}), () => undefined]) {
        f = await boot({ allowedHosts: undefined, isAllowedHost: answer })
        const res = await request(f.app.getHttpServer())
          .get('/oauth/google')
          .query({ tenantId: 'tenant-1' })
          .set('Host', APP)
        expectAuthError(res, 'auth.oauth_origin_not_allowed')
        await f.app.close()
      }
    })

    it('treats a throwing or rejecting isAllowedHost as a refusal', async () => {
      for (const answer of [
        () => {
          throw new Error('boom')
        },
        () => Promise.reject(new Error('boom'))
      ]) {
        f = await boot({ allowedHosts: undefined, isAllowedHost: answer })
        const res = await request(f.app.getHttpServer())
          .get('/oauth/google')
          .query({ tenantId: 'tenant-1' })
          .set('Host', APP)
        expectAuthError(res, 'auth.oauth_origin_not_allowed')
        await f.app.close()
      }
    })

    it('allows the host an isAllowedHost that answers true names', async () => {
      f = await boot({ allowedHosts: undefined, isAllowedHost: async (h: string) => h === APP })
      await start(f.app)
    })

    it('does not look at the host when the mode is off', async () => {
      f = await boot(null)
      await start(f.app, 'anything.example.net')
    })
  })

  describe('the central callback', () => {
    it('sends the browser to the origin handoff route, signing nobody in', async () => {
      f = await boot()
      const { state } = await start(f.app)

      const res = await callback(f.app, state)

      expect(res.status).toBe(302)
      expectHandoffLocation(res.headers['location'], APP)
      expect(res.headers['set-cookie']).toBeUndefined()
    })

    it('needs no cookie, since the central host never held one', async () => {
      f = await boot()
      const { state } = await start(f.app)
      const res = await callback(f.app, state)
      expect(res.status).toBe(302)
    })

    it('writes a record that holds no address, token or credential', async () => {
      f = await boot()
      const { code } = await mint(f.app)
      const raw = (await f.redis.get(keyOf(f, 'oh', sha256(code)))) as string
      expect(raw).not.toContain(PROFILE.email)
      expect(raw).not.toContain('mock')
      expect(Object.keys(JSON.parse(raw) as object).sort()).toEqual(
        [
          'created',
          'epoch',
          'originHost',
          'provider',
          'oauthLogin',
          'stateHash',
          'tenantId',
          'userId',
          'v'
        ].sort()
      )
      expect(await f.redis.get(keyOf(f, 'oh', code))).toBeNull()
    })

    it('answers a state it never issued with oauth_failed', async () => {
      f = await boot()
      const res = await callback(f.app, 'f'.repeat(64))
      expectAuthError(res, 'auth.oauth_failed')
    })

    it('spends the state, so a replayed callback is refused', async () => {
      f = await boot()
      const { state } = await start(f.app)
      expect((await callback(f.app, state)).status).toBe(302)
      expectAuthError(await callback(f.app, state), 'auth.oauth_failed')
    })

    it('refuses a state written before the upgrade, which holds no origin', async () => {
      f = await boot()
      const state = 'a'.repeat(64)
      await f.redis.set(
        keyOf(f, 'os', sha256(state)),
        JSON.stringify({ provider: 'google', tenantId: 'tenant-1', codeVerifier: 'v' }),
        'EX',
        60
      )
      expectAuthError(await callback(f.app, state), 'auth.oauth_failed')
    })

    it('sends a provider error back to the origin, spending the state', async () => {
      f = await boot({}, {}, { errorRedirectUrl: '/login' })
      const { state } = await start(f.app)

      const res = await callback(f.app, state, { error: 'access_denied' })

      expect(res.status).toBe(302)
      expect(res.headers['location']).toBe(`http://${APP}/login?error=oauth_failed`)
      expect(await f.redis.get(keyOf(f, 'os', sha256(state)))).toBeNull()
    })

    it('refuses an origin the list dropped between the start and the return', async () => {
      const allowed = new Set([APP])
      f = await boot({ allowedHosts: undefined, isAllowedHost: (h: string) => allowed.has(h) })
      const { state } = await start(f.app)
      allowed.delete(APP)
      expectAuthError(await callback(f.app, state), 'auth.oauth_failed')
    })
  })

  describe('the handoff', () => {
    it('signs the account in on the origin host and sets its cookies', async () => {
      f = await boot()
      const { code, cookie } = await mint(f.app)

      const res = await handoff(f.app, code, APP, cookie)

      expect(res.status).toBe(200)
      expect(cookieValue(res.headers['set-cookie'], 'access_token')).toBeDefined()
      expect(cookieValue(res.headers['set-cookie'], 'oauth_state')).toBe('')
    })

    it('spends the code: a second redemption is refused', async () => {
      f = await boot()
      const { code, cookie } = await mint(f.app)
      expect((await handoff(f.app, code, APP, cookie)).status).toBe(200)
      expectAuthError(await handoff(f.app, code, APP, cookie), 'auth.oauth_failed')
    })

    it('refuses a request from another browser, and spends the code doing so', async () => {
      f = await boot()
      const { code, cookie } = await mint(f.app)
      expectAuthError(await handoff(f.app, code, APP), 'auth.oauth_failed')
      expectAuthError(await handoff(f.app, code, APP, cookie), 'auth.oauth_failed')
    })

    it('refuses a cookie that is not the one the flow started with', async () => {
      f = await boot()
      const { code } = await mint(f.app)
      expectAuthError(
        await handoff(f.app, code, APP, `oauth_state=${'e'.repeat(64)}`),
        'auth.oauth_failed'
      )
    })

    it('refuses a code redeemed on a host other than the one the flow started on', async () => {
      f = await boot()
      const { code, cookie } = await mint(f.app)
      expectAuthError(await handoff(f.app, code, OTHER, cookie), 'auth.oauth_failed')
    })

    it('refuses a code that was never minted', async () => {
      f = await boot()
      expectAuthError(await handoff(f.app, 'd'.repeat(64)), 'auth.oauth_failed')
    })

    it('refuses a malformed code as a validation failure', async () => {
      f = await boot()
      const res = await handoff(f.app, 'not-a-code')
      expectAuthError(res, 'auth.validation')
      expect(res.body.error.details).toEqual([
        { field: 'code', message: 'code must be 64 lowercase hexadecimal characters' }
      ])
    })

    it.each([
      ['a well-formed code', 'a'.repeat(64)],
      ['a malformed code', 'not-a-code']
    ])(
      'answers 404 for %s while the mode is off, and leaves the state cookie alone',
      async (_n, code) => {
        f = await boot(null, {}, { errorRedirectUrl: '/login' })
        const res = await handoff(f.app, code, APP, `oauth_state=${'e'.repeat(64)}`)
        expect(res.status).toBe(404)
        expect(res.headers['location']).toBeUndefined()
        expect(res.headers['set-cookie']).toBeUndefined()
      }
    )

    it('answers 404 for a request with no code while the mode is off', async () => {
      f = await boot(null)
      const res = await request(f.app.getHttpServer()).get('/oauth/handoff').set('Host', APP)
      expect(res.status).toBe(404)
    })

    it('answers 404 while the mode is configured but off', async () => {
      f = await boot({ enabled: false })
      expect((await handoff(f.app, 'a'.repeat(64), APP)).status).toBe(404)
    })

    it('refuses a code whose record lapsed, and opens no session', async () => {
      f = await boot()
      const { code, cookie } = await mint(f.app)
      await f.redis.pexpire(keyOf(f, 'oh', sha256(code)), 1)
      await new Promise((resolve) => setTimeout(resolve, 20))

      const res = await handoff(f.app, code, APP, cookie)

      expectAuthError(res, 'auth.oauth_failed')
      expect(cookieValue(res.headers['set-cookie'], 'access_token')).toBeUndefined()
      expect(await f.repo.findByEmail({ email: PROFILE.email, tenantId: 'tenant-1' })).toBeTruthy()
    })

    it('refuses an account that was banned between the callback and the handoff, as oauth_failed', async () => {
      f = await boot()
      const { code, cookie } = await mint(f.app)
      const user = await f.repo.findByEmail({ email: PROFILE.email, tenantId: 'tenant-1' })
      expect(user).toBeTruthy()
      await f.repo.updateStatus({
        id: (user as { id: string }).id,
        tenantId: 'tenant-1',
        status: 'BANNED'
      })

      const res = await handoff(f.app, code, APP, cookie)

      expectAuthError(res, 'auth.oauth_failed')
      expect(cookieValue(res.headers['set-cookie'], 'access_token')).toBeUndefined()
    })

    it('hands an account with a second factor the challenge, not a session', async () => {
      f = await boot()
      await turnOnSecondFactor(f)

      const second = await mint(f.app)
      const res = await handoff(f.app, second.code, APP, second.cookie)

      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({ mfaRequired: true })
      expect(cookieValue(res.headers['set-cookie'], 'access_token')).toBeUndefined()
    })

    it('refuses a code redeemed on another host, and the record is spent for the right host too', async () => {
      f = await boot()
      const { code, cookie } = await mint(f.app)
      expectAuthError(await handoff(f.app, code, OTHER, cookie), 'auth.oauth_failed')
      expectAuthError(await handoff(f.app, code, APP, cookie), 'auth.oauth_failed')
    })

    it('refuses a foreign cookie, and the record is spent for the right cookie too', async () => {
      f = await boot()
      const { code, cookie } = await mint(f.app)
      const foreign = `oauth_state=${'e'.repeat(64)}`
      expectAuthError(await handoff(f.app, code, APP, foreign), 'auth.oauth_failed')
      expectAuthError(await handoff(f.app, code, APP, cookie), 'auth.oauth_failed')
    })

    it('lets exactly one of two simultaneous redemptions of one code and cookie sign in, and opens one session', async () => {
      f = await boot()
      const { code, cookie } = await mint(f.app)

      const both = await Promise.all([
        handoff(f.app, code, APP, cookie),
        handoff(f.app, code, APP, cookie)
      ])

      const won = both.filter((res) => res.status === 200)
      const lost = both.filter((res) => res.status !== 200)
      expect(won).toHaveLength(1)
      expect(lost).toHaveLength(1)
      expect(cookieValue(won[0]?.headers['set-cookie'], 'access_token')).toBeDefined()
      expectAuthError(lost[0] as (typeof both)[number], 'auth.oauth_failed')
      expect(cookieValue(lost[0]?.headers['set-cookie'], 'access_token')).toBeUndefined()
      expect(cookieValue(lost[0]?.headers['set-cookie'], 'refresh_token')).toBeUndefined()
      const sessions = await request(f.app.getHttpServer())
        .get('/sessions')
        .set('Cookie', jarOf(won[0]?.headers['set-cookie']))
      expect(sessions.status).toBe(200)
      expect(sessions.body as unknown[]).toHaveLength(1)
    })
  })

  describe('the handoff response headers', () => {
    it('carries no-store and no-referrer on a success that redirects', async () => {
      f = await boot({}, {}, { successRedirectUrl: '/dashboard' })
      const { code, cookie } = await mint(f.app)
      const res = await handoff(f.app, code, APP, cookie)
      expect(res.status).toBe(302)
      expect(res.headers['location']).toBe('/dashboard')
      expectHandoffHeaders(res)
    })

    it('carries no-store and no-referrer on a success that answers JSON', async () => {
      f = await boot()
      const { code, cookie } = await mint(f.app)
      const res = await handoff(f.app, code, APP, cookie)
      expect(res.status).toBe(200)
      expectHandoffHeaders(res)
    })

    it('carries no-store and no-referrer on the second-factor challenge', async () => {
      f = await boot()
      await turnOnSecondFactor(f)
      const { code, cookie } = await mint(f.app)
      const res = await handoff(f.app, code, APP, cookie)
      expect(res.body).toMatchObject({ mfaRequired: true })
      expectHandoffHeaders(res)
    })

    it('carries no-store and no-referrer on a refusal answered as 401', async () => {
      f = await boot()
      const { code } = await mint(f.app)
      const res = await handoff(f.app, code, APP)
      expectAuthError(res, 'auth.oauth_failed')
      expectHandoffHeaders(res)
    })

    it('carries no-store and no-referrer on a refusal redirected to the error page', async () => {
      f = await boot({}, {}, { errorRedirectUrl: '/login' })
      const { code } = await mint(f.app)
      const res = await handoff(f.app, code, APP)
      expect(res.status).toBe(302)
      expect(res.headers['location']).toBe('/login?error=oauth_failed')
      expectHandoffHeaders(res)
    })

    it('carries no-store and no-referrer on a malformed code refused before the handler runs', async () => {
      f = await boot()
      const res = await handoff(f.app, 'not-a-code')
      expectAuthError(res, 'auth.validation')
      expectHandoffHeaders(res)
    })

    it('leaves the headers of the central callback as they were', async () => {
      f = await boot()
      const { state } = await start(f.app)
      const res = await callback(f.app, state)
      expect(res.status).toBe(302)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.headers['referrer-policy']).toBeUndefined()
    })
  })

  describe('the cookies of the handoff response', () => {
    /** The name of each cookie a response sets, and the attributes of each, by name. */
    function attributesByName(setCookie: string | string[] | undefined): Map<string, string[]> {
      const list = Array.isArray(setCookie) ? setCookie : setCookie === undefined ? [] : [setCookie]
      return new Map(
        list.map((c) => {
          const [pair = '', ...rest] = c.split(';')
          return [pair.split('=')[0] ?? '', rest.map((a) => a.trim().toLowerCase())]
        })
      )
    }

    it('sets every session cookie on the host alone, with no Domain', async () => {
      f = await boot()
      const { code, cookie } = await mint(f.app)

      const res = await handoff(f.app, code, APP, cookie)

      expect(res.status).toBe(200)
      const cookies = attributesByName(res.headers['set-cookie'])
      for (const name of SESSION_COOKIES) {
        expect(cookies.has(name)).toBe(true)
      }
      for (const [name, attributes] of cookies) {
        expect({ name, domain: attributes.filter((a) => a.startsWith('domain=')) }).toEqual({
          name,
          domain: []
        })
      }
    })

    it('sets the second-factor challenge cookie on the host alone, with no Domain', async () => {
      f = await boot()
      await turnOnSecondFactor(f)
      const { code, cookie } = await mint(f.app)

      const res = await handoff(f.app, code, APP, cookie)

      expect(res.body).toMatchObject({ mfaRequired: true })
      const cookies = attributesByName(res.headers['set-cookie'])
      expect(cookies.has('mfa_temp_token')).toBe(true)
      for (const [name, attributes] of cookies) {
        expect({ name, domain: attributes.filter((a) => a.startsWith('domain=')) }).toEqual({
          name,
          domain: []
        })
      }
    })
  })

  describe('a sign-in in flight during a deploy', () => {
    it('is refused when it began before the upgrade, and a new one then succeeds', async () => {
      f = await boot()
      const old = 'b'.repeat(64)
      await f.redis.set(
        keyOf(f, 'os', sha256(old)),
        JSON.stringify({ provider: 'google', tenantId: 'tenant-1', codeVerifier: 'v' }),
        'EX',
        60
      )
      expectAuthError(await callback(f.app, old), 'auth.oauth_failed')

      const { code, cookie } = await mint(f.app)
      expect((await handoff(f.app, code, APP, cookie)).status).toBe(200)
    })
  })

  describe('the central host as the originating host', () => {
    // Scenario: the central host is also a host a sign-in starts on. Expected: the same three steps as for any
    // other host (state, callback, handoff), the handoff record included, with no shortcut past it.
    it('signs in on the central host when the flow started there, through the handoff', async () => {
      f = await boot({ allowedHosts: [CENTRAL] })
      const { state, cookie } = await start(f.app, CENTRAL)

      const returned = await callback(f.app, state)
      expect(returned.status).toBe(302)
      expectHandoffLocation(returned.headers['location'], CENTRAL)
      expect(cookieValue(returned.headers['set-cookie'], 'access_token')).toBeUndefined()
      const code = codeFrom(returned.headers['location'])
      expect(await f.redis.get(keyOf(f, 'oh', sha256(code)))).not.toBeNull()

      const res = await handoff(f.app, code, CENTRAL, cookie)

      expect(res.status).toBe(200)
      expect(cookieValue(res.headers['set-cookie'], 'access_token')).toBeDefined()
      expect(await f.redis.get(keyOf(f, 'oh', sha256(code)))).toBeNull()
      expectAuthError(await handoff(f.app, code, CENTRAL, cookie), 'auth.oauth_failed')
    })
  })
})

describe('central OAuth callback with a required event store (E2E)', () => {
  const EMAIL = 'invitee.central@example.com'
  const roles = {
    hierarchy: { owner: ['editor', 'viewer'], editor: ['viewer'], viewer: [] },
    ownerRole: 'owner'
  }
  let f: Fixture
  let storeDown = false

  beforeAll(async () => {
    const repositories = memoryRepositories()
    const events = {
      append: async (): Promise<void> => {
        if (storeDown) throw new Error('event store down')
      }
    }
    const hook = { current: { action: 'create' } as OAuthLoginResult }
    const hooks: IAuthHooks = { onOAuthLogin: async () => hook.current }
    const plugin: OAuthProviderPlugin = {
      name: 'google',
      authorizeUrl: (state: string) => `https://idp.example.com/a?state=${state}`,
      exchangeCode: async () => ({ access_token: 'at', token_type: 'Bearer' }),
      fetchProfile: async () => ({ ...PROFILE, email: EMAIL, providerId: 'g-central-inv' })
    }
    const booted = await bootstrapTestApp(
      {
        tokenDelivery: 'cookie',
        events: { enabled: true, mode: 'required' },
        workspaces: { enabled: true, roles },
        oauth: {
          google: {
            clientId: 'id',
            clientSecret: 'secret',
            callbackUrl: `https://${CENTRAL}/auth/oauth/google/callback`
          },
          centralCallback: { enabled: true, allowedHosts: [APP] }
        }
      },
      {
        controllers: { auth: true, workspaces: true, workspaceInvitations: true, oauth: true },
        extraModuleProviders: [
          { provide: BYMAX_AUTH_HOOKS, useValue: hooks },
          { provide: BYMAX_AUTH_EVENT_REPOSITORY, useValue: events },
          { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: repositories.workspaces },
          { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useValue: repositories.memberships }
        ],
        mutateBuilder: (builder) =>
          builder.overrideProvider(OAUTH_PLUGINS).useValue([plugin]) as typeof builder
      }
    )
    f = { ...booted, hook, plugin }
  })

  afterAll(async () => {
    await f?.app.close()
  })

  it('answers service_unavailable, opens no session and spends the code, leaving the membership', async () => {
    const http = f.app.getHttpServer()
    const signUp = await request(http).post('/register').send({
      email: 'owner.central@example.com',
      password: 'SuperSecret123!',
      name: 'Owner',
      tenantId: 'tenant-1'
    })
    const owner = signUp.body as { accessToken?: string; user: { id: string } }
    await f.repo.updateEmailVerified({ id: owner.user.id, tenantId: 'tenant-1', verified: true })
    const cookies = [signUp.headers['set-cookie'] ?? []].flat()
    const jar = cookies.map((c) => c.split(';')[0]).join('; ')
    const created = await request(http)
      .post('/workspaces')
      .set('Cookie', jar)
      .send({ name: 'Team' })
    const workspaceId = (created.body as { id: string }).id
    await request(http)
      .post(`/workspaces/${workspaceId}/invitations`)
      .set('Cookie', jar)
      .send({ email: EMAIL, role: 'editor' })
    const mail = [...f.email.sentEmails].reverse().find((sent) => sent.to === EMAIL)
    const token = /[0-9a-f]{64}/.exec(mail?.html ?? '')?.[0] ?? ''

    const begin = await request(http)
      .get('/oauth/google')
      .query({ tenantId: 'tenant-1', workspaceInvitation: token })
      .set('Host', APP)
    const state = stateOf(begin.headers['location'])
    const back = await callback(f.app, state)
    expect(back.status).toBe(302)
    const code = codeFrom(back.headers['location'])

    storeDown = true
    const res = await handoff(f.app, code, APP, `oauth_state=${state}`)
    storeDown = false

    expectAuthError(res, 'auth.service_unavailable')
    expect(cookieValue(res.headers['set-cookie'], 'access_token')).toBeUndefined()
    expectAuthError(await handoff(f.app, code, APP, `oauth_state=${state}`), 'auth.oauth_failed')
    const user = await f.repo.findByEmail({ email: EMAIL, tenantId: 'tenant-1' })
    const membership = await f.app
      .get<IMembershipRepository>(BYMAX_AUTH_MEMBERSHIP_REPOSITORY, { strict: false })
      .find({ tenantId: 'tenant-1', workspaceId, userId: user?.id ?? '' })
    expect(membership).toMatchObject({ role: 'editor', status: 'active' })

    f.hook.current = { action: 'link' }
    const again = await mint(f.app)
    expect((await handoff(f.app, again.code, APP, again.cookie)).status).toBe(200)
  })
})
