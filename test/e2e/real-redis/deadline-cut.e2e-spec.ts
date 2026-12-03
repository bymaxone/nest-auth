/**
 * @fileoverview A session-issuing request cut by the consumer's request deadline, on a real Redis
 * whose replies are slow.
 *
 * The deadline answers `504` and aborts its signal, which the library reads: a session write or
 * rotation that starts after the abort is refused, so a login the client never saw leaves no
 * session behind and, at the session limit, evicts none. Each row starts an account with two real
 * sessions under a limit of two, cuts one request, waits until the work it left behind has
 * reached the store, and then asks the two real sessions whether they still refresh.
 *
 * The cut is made by `slow-store.ts`: every Redis reply is held 250 ms and the deadline is 200 ms,
 * so the `504` is written before the first reply reaches the library and the whole flow runs
 * after it, across awaits: the rows therefore also prove the signal survives them.
 *
 * The two controls hold with or without the check: the harness answers 504, and an uncut third
 * login evicts the oldest session, so the limit the rows rely on is real.
 *
 * @layer Test
 */

import { Logger, type INestApplication } from '@nestjs/common'
import IORedis from 'ioredis'
import request from 'supertest'

import { BYMAX_AUTH_HOOKS, BYMAX_AUTH_REDIS_CLIENT } from '../../../src/server/bymax-auth.constants'
import { generateTotp } from '../../../src/server/crypto/totp'
import type { BymaxAuthModuleOptions } from '../../../src/server/interfaces/auth-module-options.interface'
import type { IAuthHooks } from '../../../src/server/interfaces/auth-hooks.interface'
import type { OAuthProviderPlugin } from '../../../src/server/interfaces/oauth-provider.interface'
import { OAUTH_PLUGINS } from '../../../src/server/oauth/oauth.constants'
import { bootstrapTestApp, type ExtraBootstrapOptions } from '../setup'
import { requestDeadline, SlowStore, type Deadline } from './slow-store'

const PASSWORD = 'DeadlineCut123!-xyz'
const TENANT = 'tenant-1'
/** The limit every row runs under: two real sessions fill it. */
const LIMIT = 2
/** How long each Redis reply is held while a cut is made. */
const REPLY_DELAY_MS = 250
/** The request deadline while a cut is made: below one reply, so nothing was answered yet. */
const DEADLINE_MS = 200
/** How long the store must stay silent before the cut request's leftover work counts as done. */
const QUIET_MS = 2_000

interface Tokens {
  accessToken: string
  refreshToken: string
}

/** What a row reads after a cut: the cut's answer and the state of the account's real sessions. */
interface Outcome {
  cut: number
  cutTokens: boolean
  /** How many sessions the viewer's own list holds, or the refusal when it has none to list. */
  listed: number | string
  refresh: Record<string, string>
}

/** `"200"`, or the status and the library's error code of a refusal: `"401 auth.<code>"`. */
function answerOf(res: request.Response): string {
  const code = (res.body as { error?: { code?: string } } | undefined)?.error?.code
  return code === undefined ? String(res.status) : `${res.status} ${code}`
}

let app: INestApplication
let store: SlowStore
let client: IORedis
const deadline: Deadline = { boundMs: undefined }

/** Boots the library behind the deadline, on a client that reaches Redis through the slow proxy. */
async function boot(
  overrides: Partial<BymaxAuthModuleOptions> = {},
  extra: ExtraBootstrapOptions = {}
): Promise<void> {
  const target = new URL(process.env['BYMAX_E2E_REDIS_URL'] as string)
  store = new SlowStore({ host: target.hostname, port: Number(target.port) })
  client = new IORedis(await store.start())
  const booted = await bootstrapTestApp(
    {
      tokenDelivery: 'bearer',
      sessions: { enabled: true, defaultMaxSessions: LIMIT },
      ...overrides
    },
    {
      ...extra,
      mutateBuilder: (builder) => {
        const own = extra.mutateBuilder ? extra.mutateBuilder(builder) : builder
        return own.overrideProvider(BYMAX_AUTH_REDIS_CLIENT).useValue(client)
      },
      beforeInit: (nest) => nest.use(requestDeadline(deadline))
    }
  )
  app = booted.app
}

afterEach(async () => {
  deadline.boundMs = undefined
  await app.close()
  client.disconnect()
  await store.stop()
})

/** Sends one request with the store slow and the deadline armed, then waits for its leftover work. */
async function cut(send: () => Promise<request.Response>): Promise<request.Response> {
  store.delayMs = REPLY_DELAY_MS
  deadline.boundMs = DEADLINE_MS
  try {
    return await send()
  } finally {
    deadline.boundMs = undefined
    await store.drained(QUIET_MS)
    store.delayMs = 0
  }
}

const http = (): ReturnType<typeof request> => request(app.getHttpServer())

function tokensOf(res: request.Response): Tokens {
  expect(res.body).toEqual(
    expect.objectContaining({ accessToken: expect.any(String), refreshToken: expect.any(String) })
  )
  return {
    accessToken: res.body.accessToken as string,
    refreshToken: res.body.refreshToken as string
  }
}

const register = (email: string): Promise<request.Response> =>
  http().post('/register').send({ email, password: PASSWORD, name: 'Cut', tenantId: TENANT })

const login = (email: string): Promise<request.Response> =>
  http().post('/login').send({ email, password: PASSWORD, tenantId: TENANT })

const refresh = (refreshToken: string): Promise<request.Response> =>
  http().post('/refresh').send({ refreshToken })

/** Reads the account's sessions through `viewer`, then whether each named session still refreshes. */
async function observe(
  answered: request.Response,
  viewer: Tokens,
  sessions: Record<string, Tokens>
): Promise<Outcome> {
  const listed = await http()
    .get('/sessions')
    .set('Authorization', `Bearer ${viewer.accessToken}`)
    .send({ refreshToken: viewer.refreshToken })
  const refreshed: Record<string, string> = {}
  for (const [name, tokens] of Object.entries(sessions)) {
    refreshed[name] = answerOf(await refresh(tokens.refreshToken))
  }
  return {
    cut: answered.status,
    cutTokens: typeof answered.body?.refreshToken === 'string',
    listed: Array.isArray(listed.body) ? listed.body.length : answerOf(listed),
    refresh: refreshed
  }
}

/** An account with two real sessions: R from its registration, A from a password login. */
async function passwordAccount(email: string): Promise<{ R: Tokens; A: Tokens }> {
  const R = tokensOf(await register(email))
  const A = tokensOf(await login(email))
  return { R, A }
}

describe('a password login cut by the request deadline (real Redis, slow store)', () => {
  beforeEach(() => boot())

  // Scenario: the harness itself. Expected: the cut login is answered 504 with no tokens, which is
  // what every row below relies on, and it holds whether or not the library refuses the cut work.
  it('answers the cut login 504, with no tokens', async () => {
    await passwordAccount('cut-control@example.com')

    const answered = await cut(() => login('cut-control@example.com'))

    expect(answered.status).toBe(504)
    expect(answered.body?.refreshToken).toBeUndefined()
  })

  // Scenario: a cut login whose handler is refused after the 504 was already sent. Expected: the
  // refusal reaches no one: no unhandled rejection, no uncaught exception, and nothing logged that
  // carries a token or the password. Why: the host's deadline owns the response by then, and a
  // late write to it, or a rejection nobody awaits, would take the process down.
  it('raises nothing and logs no secret when the cut login is refused after the 504', async () => {
    await passwordAccount('cut-quiet@example.com')
    const stray: unknown[] = []
    const record = (error: unknown): number => stray.push(error)
    process.on('unhandledRejection', record)
    process.on('uncaughtException', record)
    const logged: string[] = []
    const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '))
      })
    )

    try {
      const answered = await cut(() => login('cut-quiet@example.com'))
      expect(answered.status).toBe(504)
      await new Promise((resolve) => setTimeout(resolve, 100))
    } finally {
      process.off('unhandledRejection', record)
      process.off('uncaughtException', record)
      for (const spy of spies) spy.mockRestore()
    }

    expect(stray).toEqual([])
    expect(logged.join('\n')).not.toMatch(/eyJ|refreshToken|DeadlineCut123/)
  })

  // Scenario: the limit the rows rely on, with no cut. Expected: a third real login evicts R.
  it('evicts the oldest session on an uncut third login (control)', async () => {
    const { R, A } = await passwordAccount('cut-uncut@example.com')
    const third = await login('cut-uncut@example.com')

    const outcome = await observe(third, tokensOf(third), { R, A })

    expect(outcome).toEqual({
      cut: 200,
      cutTokens: true,
      listed: 2,
      refresh: { R: '401 auth.refresh_token_invalid', A: '200' }
    })
  })

  // Scenario: one cut login. Expected: the answer said it failed, so the account is as it was —
  // R and A still refresh and the list holds those two.
  it('leaves both real sessions alive after one cut login', async () => {
    const { R, A } = await passwordAccount('cut-once@example.com')

    const outcome = await observe(await cut(() => login('cut-once@example.com')), A, { R, A })

    expect(outcome).toEqual({
      cut: 504,
      cutTokens: false,
      listed: 2,
      refresh: { R: '200', A: '200' }
    })
  })

  // Scenario: two cut logins in a row. Expected: R and A still refresh.
  it('leaves both real sessions alive after two cut logins', async () => {
    const { R, A } = await passwordAccount('cut-twice@example.com')
    await cut(() => login('cut-twice@example.com'))

    const outcome = await observe(await cut(() => login('cut-twice@example.com')), A, { R, A })

    expect(outcome).toEqual({
      cut: 504,
      cutTokens: false,
      listed: 2,
      refresh: { R: '200', A: '200' }
    })
  })

  // Scenario: a cut login, then its retry with the store healthy. Expected: the retry is a normal
  // third login, so it evicts R and only R.
  it('costs only the oldest session when a cut login is retried', async () => {
    const { R, A } = await passwordAccount('cut-retry@example.com')
    await cut(() => login('cut-retry@example.com'))
    const retried = await login('cut-retry@example.com')

    const outcome = await observe(retried, tokensOf(retried), { R, A })

    expect(outcome).toEqual({
      cut: 200,
      cutTokens: true,
      listed: 2,
      refresh: { R: '401 auth.refresh_token_invalid', A: '200' }
    })
  })
})

describe('a registration cut by the request deadline (real Redis, slow store)', () => {
  beforeEach(() => boot())

  // Scenario: a cut registration, then the account's first real login. Expected: the cut wrote no
  // session, so the login is the account's only one. No eviction is reachable here: the account is new, so it holds no
  // real session the registration could evict.
  it('writes no session for a cut registration', async () => {
    const answered = await cut(() => register('cut-register@example.com'))
    const first = tokensOf(await login('cut-register@example.com'))

    const outcome = await observe(answered, first, { first })

    expect(outcome).toEqual({ cut: 504, cutTokens: false, listed: 1, refresh: { first: '200' } })
  })
})

/** Enables TOTP MFA on a fresh account and ends its registration session. */
async function mfaAccount(email: string): Promise<string[]> {
  const registered = tokensOf(await register(email))
  const bearer = `Bearer ${registered.accessToken}`
  const setup = await http()
    .post('/mfa/setup')
    .set('Authorization', bearer)
    .send({ password: PASSWORD })
  const secret = setup.body.secret as string
  const enabled = await http()
    .post('/mfa/verify-enable')
    .set('Authorization', bearer)
    .send({ code: generateTotp(secret) })
  expect(enabled.status).toBe(204)
  await http().post('/logout').send({ refreshToken: registered.refreshToken })
  return setup.body.recoveryCodes as string[]
}

/** A password login of an MFA account followed by its challenge, answered with a recovery code. */
async function challenge(email: string, code: string): Promise<request.Response> {
  const started = await login(email)
  return http()
    .post('/mfa/challenge')
    .send({ mfaTempToken: started.body.mfaTempToken as string, code })
}

describe('an MFA challenge cut by the request deadline (real Redis, slow store)', () => {
  beforeEach(() => boot())

  // Scenario: an MFA account with two real sessions, each from a completed challenge; a third
  // challenge is cut. Expected: R and A still refresh.
  it('leaves both real sessions alive after a cut challenge', async () => {
    const codes = await mfaAccount('cut-mfa@example.com')
    const R = tokensOf(await challenge('cut-mfa@example.com', codes[0] as string))
    const A = tokensOf(await challenge('cut-mfa@example.com', codes[1] as string))
    const started = await login('cut-mfa@example.com')

    const answered = await cut(() =>
      http()
        .post('/mfa/challenge')
        .send({ mfaTempToken: started.body.mfaTempToken as string, code: codes[2] as string })
    )

    const outcome = await observe(answered, A, { R, A })
    expect(outcome).toEqual({
      cut: 504,
      cutTokens: false,
      listed: 2,
      refresh: { R: '200', A: '200' }
    })
  })
})

/** A provider that answers every exchange with the same profile. */
function provider(): OAuthProviderPlugin {
  return {
    name: 'google',
    authorizeUrl: (state: string): string => `https://example.com/oauth/google?state=${state}`,
    exchangeCode: async () => ({ access_token: 'token', token_type: 'Bearer' }),
    fetchProfile: async () => ({
      provider: 'google',
      providerId: 'google-cut',
      email: 'cut-oauth@example.com',
      name: 'Cut',
      emailVerified: true
    })
  }
}

/** Creates the account on its first sign-in and links it on every later one. */
const oauthHooks: IAuthHooks = {
  onOAuthLogin: (_profile, existingUser) => ({ action: existingUser ? 'link' : 'create' })
}

/** One OAuth sign-in: the initiation with the store healthy, then the callback through `send`. */
async function oauthSignIn(
  send: (call: () => Promise<request.Response>) => Promise<request.Response>
): Promise<request.Response> {
  const started = await http().get('/oauth/google').query({ tenantId: TENANT })
  const state = new URL(started.headers['location'] as string).searchParams.get('state') as string
  return send(() =>
    http()
      .get('/oauth/google/callback')
      .set('Cookie', `oauth_state=${state}`)
      .query({ code: 'code', state })
  )
}

describe('an OAuth callback cut by the request deadline (real Redis, slow store)', () => {
  beforeEach(() =>
    boot(
      {
        oauth: {
          google: {
            clientId: 'client',
            clientSecret: 'secret',
            callbackUrl: 'https://app.example.com/oauth/google/callback'
          }
        }
      },
      {
        controllers: { auth: true, mfa: true, passwordReset: true, sessions: true, oauth: true },
        extraModuleProviders: [{ provide: BYMAX_AUTH_HOOKS, useValue: oauthHooks }],
        mutateBuilder: (builder) => builder.overrideProvider(OAUTH_PLUGINS).useValue([provider()])
      }
    )
  )

  // Scenario: an OAuth account with two real sessions; a third callback is cut. Expected: R and A
  // still refresh.
  it('leaves both real sessions alive after a cut callback', async () => {
    const R = tokensOf(await oauthSignIn((call) => call()))
    const A = tokensOf(await oauthSignIn((call) => call()))

    const answered = await oauthSignIn(cut)

    const outcome = await observe(answered, A, { R, A })
    expect(outcome).toEqual({
      cut: 504,
      cutTokens: false,
      listed: 2,
      refresh: { R: '200', A: '200' }
    })
  })
})

describe('a refresh cut by the request deadline (real Redis, slow store)', () => {
  beforeEach(() => boot())

  // Scenario: A's refresh is cut, then retried with the same token inside the grace window.
  // Expected: the retry recovers A and the account still holds two sessions, R and A.
  it('keeps the account at two sessions when a cut refresh is retried in the grace window', async () => {
    const { R, A } = await passwordAccount('cut-refresh@example.com')
    await cut(() => refresh(A.refreshToken))
    const retried = await refresh(A.refreshToken)

    const outcome = await observe(retried, tokensOf(retried), { R })

    expect(outcome).toEqual({ cut: 200, cutTokens: true, listed: 2, refresh: { R: '200' } })
  })
})
