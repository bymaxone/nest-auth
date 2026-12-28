/**
 * End-to-end central OAuth callback, the two rows that need a second host and a workspace: a workspace
 * invitation that travels through the handoff, and the address and user agent the session records.
 *
 * The application host and the central host are two browsers' worth of state: the `oauth_state` cookie is
 * set by the application host only, and the central host is called without one.
 *
 * @layer Test
 */

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import { sha256 } from '../../src/server/crypto/secure-token'
import type { IAuthHooks, OAuthLoginResult } from '../../src/server/interfaces/auth-hooks.interface'
import type { IMembershipRepository } from '../../src/server/interfaces/membership-repository.interface'
import type {
  OAuthProfile,
  OAuthProviderPlugin
} from '../../src/server/interfaces/oauth-provider.interface'
import { OAUTH_PLUGINS } from '../../src/server/oauth/oauth.constants'
import { SessionService } from '../../src/server/services/session.service'
import type { BootstrappedTestApp } from './setup'
import { bootstrapTestApp, expectAuthError } from './setup'
import { memoryRepositories } from './workspace-memory-repositories'

const APP = 'app.example.com'
const CENTRAL = 'auth.example.com'
const TENANT = 'tenant-1'
const INVITEE = 'invitee.handoff@example.com'
const PASSWORD = 'SuperSecret123!'
const ROLES = {
  hierarchy: { owner: ['editor', 'viewer'], editor: ['viewer'], viewer: [] },
  ownerRole: 'owner'
}
const PROFILE: OAuthProfile = {
  provider: 'google',
  providerId: 'g-handoff-1',
  email: INVITEE,
  name: 'Invitee',
  emailVerified: true
}

/** Trusts the loopback peer supertest connects from, so `X-Forwarded-For` names the client. */
const trustLoopback = (address: string): boolean =>
  address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'

let b: BootstrappedTestApp
let profile: OAuthProfile = PROFILE
let app: INestApplication

beforeAll(async () => {
  const repositories = memoryRepositories()
  const hooks: IAuthHooks = {
    onOAuthLogin: async (): Promise<OAuthLoginResult> => ({ action: 'create' })
  }
  const plugin: OAuthProviderPlugin = {
    name: 'google',
    authorizeUrl: (state: string) => `https://idp.example.com/a?state=${state}`,
    exchangeCode: async () => ({ access_token: 'at', token_type: 'Bearer' }),
    fetchProfile: async () => profile
  }
  b = await bootstrapTestApp(
    {
      tokenDelivery: 'cookie',
      workspaces: { enabled: true, roles: ROLES },
      rateLimit: { enabled: true, clientIpSource: 'trusted-proxy' },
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
      controllers: {
        auth: true,
        sessions: true,
        workspaces: true,
        workspaceInvitations: true,
        oauth: true
      },
      extraModuleProviders: [
        { provide: BYMAX_AUTH_HOOKS, useValue: hooks },
        { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: repositories.workspaces },
        { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useValue: repositories.memberships }
      ],
      mutateBuilder: (builder) =>
        builder.overrideProvider(OAUTH_PLUGINS).useValue([plugin]) as typeof builder,
      beforeInit: (nest) => {
        const express = nest.getHttpAdapter().getInstance() as {
          set(name: string, value: unknown): void
        }
        express.set('trust proxy', trustLoopback)
      }
    }
  )
  app = b.app
})

afterAll(async () => {
  await app?.close()
})

function keyOf(kind: 'os' | 'oh', hash: string): string {
  return `${app.get<{ redisNamespace: string }>(BYMAX_AUTH_OPTIONS).redisNamespace}:${kind}:${hash}`
}

function cookieValue(setCookie: string | string[] | undefined, name: string): string | undefined {
  return [setCookie ?? []]
    .flat()
    .find((c) => c.startsWith(`${name}=`))
    ?.split(';')[0]
    ?.split('=')[1]
}

/** A signed-in owner with a workspace who has invited `email`; the token is the one in the mail. */
async function invite(
  email: string,
  owner: string
): Promise<{ workspaceId: string; token: string }> {
  const http = app.getHttpServer()
  const signUp = await request(http)
    .post('/register')
    .send({ email: owner, password: PASSWORD, name: 'Owner', tenantId: TENANT })
  const user = signUp.body as { user: { id: string } }
  await b.repo.updateEmailVerified({ id: user.user.id, tenantId: TENANT, verified: true })
  const jar = [signUp.headers['set-cookie'] ?? []]
    .flat()
    .map((c) => c.split(';')[0])
    .join('; ')
  const created = await request(http).post('/workspaces').set('Cookie', jar).send({ name: 'Team' })
  const workspaceId = (created.body as { id: string }).id
  const invited = await request(http)
    .post(`/workspaces/${workspaceId}/invitations`)
    .set('Cookie', jar)
    .send({ email, role: 'editor' })
  expect(invited.status).toBe(204)
  const mail = [...b.email.sentEmails].reverse().find((sent) => sent.to === email)
  return { workspaceId, token: /[0-9a-f]{64}/.exec(mail?.html ?? '')?.[0] ?? '' }
}

function begin(token?: string): request.Test {
  const query: Record<string, string> = { tenantId: TENANT }
  if (token !== undefined) query['workspaceInvitation'] = token
  return request(app.getHttpServer()).get('/oauth/google').query(query).set('Host', APP)
}

function stateOf(res: request.Response): string {
  return new URL(String(res.headers['location'])).searchParams.get('state') ?? ''
}

function central(state: string): request.Test {
  return request(app.getHttpServer())
    .get('/oauth/google/callback')
    .query({ code: 'c', state })
    .set('Host', CENTRAL)
}

function redeem(code: string, cookie?: string): request.Test {
  const req = request(app.getHttpServer()).get('/oauth/handoff').query({ code }).set('Host', APP)
  return cookie === undefined ? req : req.set('Cookie', cookie)
}

function codeOf(res: request.Response): string {
  return new URL(String(res.headers['location'])).searchParams.get('code') ?? ''
}

function preview(token: string): request.Test {
  return request(app.getHttpServer()).post('/workspaces/invitations/preview').send({ token })
}

async function membershipOf(email: string, workspaceId: string): Promise<unknown> {
  const user = await b.repo.findByEmail({ email, tenantId: TENANT })
  return app
    .get<IMembershipRepository>(BYMAX_AUTH_MEMBERSHIP_REPOSITORY, { strict: false })
    .find({ tenantId: TENANT, workspaceId, userId: user?.id ?? '' })
}

describe('a workspace invitation through the central handoff (E2E)', () => {
  it('opens the session on the origin, with the membership and the invitation spent there', async () => {
    profile = PROFILE
    const { workspaceId, token } = await invite(INVITEE, 'owner.handoff.1@example.com')

    const started = await begin(token)
    expect(started.status).toBe(302)
    expect(started.headers['referrer-policy']).toBe('no-referrer')
    const state = stateOf(started)
    const cookie = `oauth_state=${state}`
    expect(cookieValue(started.headers['set-cookie'], 'oauth_state')).toBe(state)

    const returned = await central(state)
    expect(returned.status).toBe(302)
    expect(cookieValue(returned.headers['set-cookie'], 'access_token')).toBeUndefined()
    const code = codeOf(returned)
    const records = [
      await b.redis.get(keyOf('os', sha256(state))),
      await b.redis.get(keyOf('oh', sha256(code)))
    ]
    expect(records.map((raw) => raw !== null)).toEqual([false, true])
    for (const raw of records) expect(raw ?? '').not.toContain(token)
    expect(JSON.stringify(await b.redis.keys('*'))).not.toContain(token)
    expect(await membershipOf(INVITEE, workspaceId)).toBeNull()
    expect((await preview(token)).status).toBe(200)

    const res = await redeem(code, cookie)

    expect(res.status).toBe(200)
    expect(cookieValue(res.headers['set-cookie'], 'access_token')).toBeDefined()
    expect(await membershipOf(INVITEE, workspaceId)).toMatchObject({
      role: 'editor',
      status: 'active'
    })
    expectAuthError(await preview(token), 'auth.invalid_invitation_token')
  })

  it('refuses another browser, opens no session, and leaves the invitation usable', async () => {
    const email = 'invitee.handoff.2@example.com'
    profile = { ...PROFILE, providerId: 'g-handoff-2', email }
    const { workspaceId, token } = await invite(email, 'owner.handoff.2@example.com')
    const state = stateOf(await begin(token))
    const code = codeOf(await central(state))

    const res = await redeem(code)

    expectAuthError(res, 'auth.oauth_failed')
    expect(cookieValue(res.headers['set-cookie'], 'access_token')).toBeUndefined()
    expect(await membershipOf(email, workspaceId)).toBeNull()
    expect((await preview(token)).status).toBe(200)
    expectAuthError(await redeem(code, `oauth_state=${state}`), 'auth.oauth_failed')
  })
})

describe('the address and user agent of a central sign-in (E2E)', () => {
  const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0'
  const CHROME =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

  it('records the address and device of the handoff request, not those of the callback', async () => {
    profile = { ...PROFILE, providerId: 'g-handoff-3', email: 'ip.handoff@example.com' }
    const state = stateOf(await begin())
    const returned = await central(state)
      .set('X-Forwarded-For', '198.51.100.7')
      .set('User-Agent', FIREFOX)
    const code = codeOf(returned)

    const res = await redeem(code, `oauth_state=${state}`)
      .set('X-Forwarded-For', '203.0.113.9')
      .set('User-Agent', CHROME)

    expect(res.status).toBe(200)
    const user = await b.repo.findByEmail({ email: profile.email, tenantId: TENANT })
    const sessions = await app
      .get(SessionService, { strict: false })
      .listSessions({ userId: user?.id ?? '', tenantId: TENANT })
    expect(sessions).toHaveLength(1)
    expect(sessions[0]).toMatchObject({
      ip: '203.0.113.9',
      device: expect.stringContaining('Chrome')
    })
    expect(JSON.stringify(sessions)).not.toContain('198.51.100.7')
    expect(JSON.stringify(sessions)).not.toContain('Firefox')
  })
})
