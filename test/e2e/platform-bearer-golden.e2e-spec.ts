/**
 * End-to-end golden record of the platform plane in its default delivery mode.
 *
 * `platform.tokenDelivery` defaults to `'bearer'`, and the bearer plane must answer every request
 * with the same status, the same headers and the same body as it did before cookie delivery
 * existed. This spec drives the whole bearer flow, normalizes only what varies by run (token
 * values, timestamps, ids), and compares the result with a committed record, so any change in a
 * response of the default mode, however small, fails here by name.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import request from 'supertest'

import { PasswordService } from '../../src/server/services/password.service'
import { bootstrapTestApp } from './setup'
import type { BootstrappedTestApp } from './setup'

const GOLDEN_PATH = join(process.cwd(), 'test', 'e2e', 'fixtures', 'platform-bearer-golden.json')
const EMAIL = 'admin@platform.test'
const PASSWORD = 'PlatformPass123!'

/** A response reduced to what a client can observe, with the per-run values replaced. */
interface Observed {
  readonly step: string
  readonly status: number
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>
  readonly body: unknown
}

const OBSERVED_HEADERS = [
  'content-type',
  'cache-control',
  'pragma',
  'expires',
  'set-cookie',
  'www-authenticate',
  'vary'
] as const

/** Replaces the values that differ from run to run, keeping every key and every shape. */
function normalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalize)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => {
      if (typeof entry === 'string' && /token$/i.test(key)) return [key, '<token>']
      if (typeof entry === 'string' && /(At|Date)$/.test(key)) return [key, '<date>']
      return [key, normalize(entry)]
    })
  )
}

function observe(step: string, res: request.Response): Observed {
  const headers = Object.fromEntries(
    OBSERVED_HEADERS.map((name) => [name, res.headers[name]] as const)
  )
  return { step, status: res.status, headers, body: normalize(res.body) }
}

type Http = ReturnType<BootstrappedTestApp['app']['getHttpServer']>

interface Pair {
  readonly accessToken: string
  readonly refreshToken: string
}

const LOGIN = { email: EMAIL, password: PASSWORD }

/** Logs in, then reads /me with and without a credential. Returns the pair the login issued. */
async function loginAndRead(http: Http, steps: Observed[]): Promise<Pair> {
  steps.push(
    observe(
      'login with a wrong password',
      await request(http)
        .post('/platform/login')
        .send({ email: EMAIL, password: 'wrong-password-1' })
    )
  )
  const login = await request(http).post('/platform/login').send(LOGIN)
  steps.push(observe('login', login))
  const pair = login.body as Pair
  const me = (): request.Test => request(http).get('/platform/me')
  steps.push(
    observe(
      'me with the bearer token',
      await me().set('Authorization', `Bearer ${pair.accessToken}`)
    )
  )
  steps.push(observe('me with no credential', await me()))
  steps.push(
    observe(
      'me with a cookie only',
      await me().set('Cookie', `platform_access_token=${pair.accessToken}`)
    )
  )
  return pair
}

/** Refreshes in every shape, then logs out and reads /me again. */
async function refreshAndLogout(http: Http, steps: Observed[], pair: Pair): Promise<void> {
  const refresh = (): request.Test => request(http).post('/platform/refresh')
  steps.push(observe('refresh with no body', await refresh()))
  steps.push(
    observe('refresh with a malformed body token', await refresh().send({ refreshToken: 7 }))
  )
  steps.push(
    observe(
      'refresh with a cookie only',
      await refresh().set('Cookie', `platform_refresh_token=${pair.refreshToken}`)
    )
  )
  const refreshed = await refresh().send({ refreshToken: pair.refreshToken })
  steps.push(observe('refresh', refreshed))
  const next = refreshed.body as Pair
  const bearer = `Bearer ${next.accessToken}`
  steps.push(
    observe(
      'logout',
      await request(http)
        .post('/platform/logout')
        .set('Authorization', bearer)
        .send({ refreshToken: next.refreshToken })
    )
  )
  steps.push(
    observe('me after logout', await request(http).get('/platform/me').set('Authorization', bearer))
  )
  steps.push(observe('logout with no credential', await request(http).post('/platform/logout')))
}

/** Ends every session, then drives the refusals around it. */
async function endAndRefuse(http: Http, steps: Observed[]): Promise<void> {
  const second = (await request(http).post('/platform/login').send(LOGIN)).body as Pair
  steps.push(
    observe(
      'delete sessions',
      await request(http)
        .delete('/platform/sessions')
        .set('Authorization', `Bearer ${second.accessToken}`)
    )
  )
  steps.push(
    observe(
      'refresh after delete sessions',
      await request(http).post('/platform/refresh').send({ refreshToken: second.refreshToken })
    )
  )
  steps.push(
    observe(
      'mfa challenge with no body',
      await request(http).post('/platform/mfa/challenge').send({})
    )
  )
  steps.push(
    observe(
      'login with an unknown property',
      await request(http)
        .post('/platform/login')
        .send({ ...LOGIN, extra: 1 })
    )
  )
  steps.push(
    observe(
      'login with no Origin and no Referer',
      await request(http).post('/platform/login').send(LOGIN)
    )
  )
}

describe('platform plane, default (bearer) delivery: golden record (E2E)', () => {
  // Scenario: a full platform session is driven in the default mode: login, /me, refresh,
  // logout, a refused /me, a second login, DELETE sessions, and the refusals around them.
  // Expected: every status, header and body equals the committed record, with the per-run
  // values normalized. Why: the opt-in cookie mode must change nothing for a deployment that
  // does not set it.
  it('answers every step of the bearer flow exactly as the committed record', async () => {
    const boot = await bootstrapTestApp(
      { platform: { enabled: true } },
      {
        controllers: { auth: true, mfa: true, passwordReset: true, sessions: true, platform: true }
      }
    )
    try {
      const passwordHash = await boot.app.get(PasswordService).hash(PASSWORD)
      boot.platformRepo.seed({
        id: 'platform-admin-1',
        email: EMAIL,
        name: 'Platform Tester',
        passwordHash,
        role: 'SUPER_ADMIN',
        status: 'active',
        mfaEnabled: false,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        lastLoginAt: null
      })
      const http = boot.app.getHttpServer()
      const steps: Observed[] = []
      const pair = await loginAndRead(http, steps)
      await refreshAndLogout(http, steps, pair)
      await endAndRefuse(http, steps)

      const golden = JSON.parse(readFileSync(GOLDEN_PATH, 'utf8')) as Observed[]
      expect(steps).toEqual(golden)
    } finally {
      await boot.app.close()
    }
  })
})
