/**
 * @fileoverview Two connections redeem one handoff code at the same moment, against a REAL Redis.
 *
 * The code is spent by `AuthRedisService.getdel`, a Lua script the server runs whole, with no other command in
 * between. `ioredis-mock` runs in one event loop and cannot show that two
 * clients, each with a socket of its own, are told apart by the server: only a real server can. Each round mints a
 * fresh code, sends the two redemptions together, and expects exactly one session.
 *
 * Two applications in ONE test process, each over its own Redis connection and the same namespace: this proves
 * the server arbitrates between connections, not between operating-system processes.
 *
 * @layer Test
 */

import { randomUUID } from 'node:crypto'

import type { INestApplication } from '@nestjs/common'
import Redis from 'ioredis'
import request from 'supertest'

import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY
} from '../../../src/server/bymax-auth.constants'
import { sha256 } from '../../../src/server/crypto/secure-token'
import type { IAuthHooks } from '../../../src/server/interfaces/auth-hooks.interface'
import type { OAuthProviderPlugin } from '../../../src/server/interfaces/oauth-provider.interface'
import { OAUTH_PLUGINS } from '../../../src/server/oauth/oauth.constants'
import { bootstrapTestApp, expectAuthError } from '../setup'

const APP = 'app.example.com'
const CENTRAL = 'auth.example.com'
const ROUNDS = 5

interface Booted {
  app: INestApplication
  repo: unknown
  close: () => Promise<void>
}

/** A `google` provider whose profile follows `account.n`, so each round signs in a new person. */
function accountPlugin(account: { n: number }): OAuthProviderPlugin {
  return {
    name: 'google',
    authorizeUrl: (state: string) => `https://idp.example.com/a?state=${state}`,
    exchangeCode: async () => ({ access_token: 'at', token_type: 'Bearer' }),
    fetchProfile: async () => ({
      provider: 'google',
      providerId: `g-race-${account.n}`,
      email: `race-${account.n}@example.com`,
      name: 'Race',
      emailVerified: true
    })
  }
}

/** One application over a Redis connection of its own, in `namespace`, over `users` when given. */
async function boot(namespace: string, account: { n: number }, users?: unknown): Promise<Booted> {
  const client = new Redis(process.env['BYMAX_E2E_REDIS_URL'] as string)
  const hooks: IAuthHooks = { onOAuthLogin: async () => ({ action: 'create' }) }
  const plugin = accountPlugin(account)
  const booted = await bootstrapTestApp(
    {
      redisNamespace: namespace,
      tokenDelivery: 'cookie',
      oauth: {
        google: {
          clientId: 'id',
          clientSecret: 'secret',
          callbackUrl: `https://${CENTRAL}/oauth/google/callback`
        },
        centralCallback: { enabled: true, allowedHosts: [APP], handoffPath: '/oauth/handoff' }
      }
    },
    {
      controllers: { auth: true, mfa: true, sessions: true, oauth: true },
      extraModuleProviders: [{ provide: BYMAX_AUTH_HOOKS, useValue: hooks }],
      mutateBuilder: (builder) => {
        const built = builder
          .overrideProvider(BYMAX_AUTH_REDIS_CLIENT)
          .useValue(client)
          .overrideProvider(OAUTH_PLUGINS)
          .useValue([plugin])
        return users === undefined
          ? built
          : built.overrideProvider(BYMAX_AUTH_USER_REPOSITORY).useValue(users)
      }
    }
  )
  return {
    app: booted.app,
    repo: booted.repo,
    close: async () => {
      await booted.app.close()
      client.disconnect()
    }
  }
}

/** Starts a flow on the first application and answers the code and the cookie of the browser that started it. */
async function mint(app: INestApplication): Promise<{ code: string; cookie: string }> {
  const started = await request(app.getHttpServer())
    .get('/oauth/google')
    .query({ tenantId: 'tenant-1' })
    .set('Host', APP)
  const state = new URL(String(started.headers['location'])).searchParams.get('state') ?? ''
  const returned = await request(app.getHttpServer())
    .get('/oauth/google/callback')
    .query({ code: 'c', state })
    .set('Host', CENTRAL)
  expect(returned.status).toBe(302)
  const code = new URL(String(returned.headers['location'])).searchParams.get('code') ?? ''
  return { code, cookie: `oauth_state=${state}` }
}

function redeem(app: INestApplication, code: string, cookie: string): request.Test {
  return request(app.getHttpServer())
    .get('/oauth/handoff')
    .query({ code })
    .set('Host', APP)
    .set('Cookie', cookie)
}

describe('a handoff code redeemed by two connections at once (E2E, real Redis)', () => {
  const namespace = `race-${randomUUID()}`
  const account = { n: 0 }
  let first: Booted
  let second: Booted
  let probe: Redis

  beforeAll(async () => {
    first = await boot(namespace, account)
    second = await boot(namespace, account, first.repo)
    probe = new Redis(process.env['BYMAX_E2E_REDIS_URL'] as string)
  })

  afterAll(async () => {
    await first?.close()
    await second?.close()
    probe?.disconnect()
  })

  it.each(Array.from({ length: ROUNDS }, (_, round) => [round]))(
    'lets exactly one of two simultaneous redemptions win, and removes the record (round %i)',
    async (round) => {
      account.n = round
      const { code, cookie } = await mint(first.app)
      const key = `${namespace}:oh:${sha256(code)}`
      expect(await probe.exists(key)).toBe(1)

      const answers = await Promise.all([
        redeem(first.app, code, cookie),
        redeem(second.app, code, cookie)
      ])

      const won = answers.filter((a) => a.status === 200)
      const lost = answers.filter((a) => a.status !== 200)
      expect(won).toHaveLength(1)
      expect(lost).toHaveLength(1)
      expect(String(won[0]?.headers['set-cookie'])).toContain('access_token=')
      expectAuthError(lost[0] as { status: number; body: unknown }, 'auth.oauth_failed')
      expect(await probe.exists(key)).toBe(0)
    }
  )
})
