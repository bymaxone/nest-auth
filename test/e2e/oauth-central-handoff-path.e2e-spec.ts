/**
 * End-to-end central OAuth callback under a global prefix: the library cannot see `app.setGlobalPrefix`, so the host
 * writes the whole public path of the handoff route in `oauth.centralCallback.handoffPath`, and the redirect from the
 * central callback must land on a route that opens the session.
 *
 * Every row follows the redirect the central callback answers, to the path it names, on a bootstrapped application.
 *
 * @layer Test
 */

import type { INestApplication } from '@nestjs/common'
import { RouterModule } from '@nestjs/core'
import request from 'supertest'

import { BYMAX_AUTH_HOOKS } from '../../src/server/bymax-auth.constants'
import { BymaxAuthModule } from '../../src/server/bymax-auth.module'
import type { IAuthHooks } from '../../src/server/interfaces/auth-hooks.interface'
import type {
  OAuthProfile,
  OAuthProviderPlugin
} from '../../src/server/interfaces/oauth-provider.interface'
import { OAUTH_PLUGINS } from '../../src/server/oauth/oauth.constants'
import { bootstrapTestApp } from './setup'

const APP = 'app.example.com'
const CENTRAL = 'auth.example.com'
const PROFILE: OAuthProfile = {
  provider: 'google',
  providerId: 'g-path-1',
  email: 'path@example.com',
  name: 'Path',
  emailVerified: true
}

/** How the host mounts the library, and what it tells the library about it. */
interface Mount {
  /** The path the controllers are really served under, with no leading slash. */
  readonly at: string
  /** `routePrefix`, which the library never applies: it only builds addresses from it. */
  readonly routePrefix?: string
  /** `app.setGlobalPrefix` (the default) or a `RouterModule` path. */
  readonly via?: 'global' | 'router'
  /** What follows `/oauth/google/callback` in the configured `callbackUrl`: nothing, or a trailing slash. */
  readonly callbackEnd?: string
}

/** Boots an application mounted as `mount` says, with the central callback on and `central` added to its block. */
async function boot(mount: Mount, central: Record<string, unknown>): Promise<INestApplication> {
  const hooks: IAuthHooks = { onOAuthLogin: async () => ({ action: 'create' }) }
  const plugin: OAuthProviderPlugin = {
    name: 'google',
    authorizeUrl: (state: string) => `https://idp.example.com/a?state=${state}`,
    exchangeCode: async () => ({ access_token: 'at', token_type: 'Bearer' }),
    fetchProfile: async () => PROFILE
  }
  const router = mount.via === 'router'
  const { app } = await bootstrapTestApp(
    {
      tokenDelivery: 'cookie',
      ...(mount.routePrefix === undefined
        ? {}
        : {
            routePrefix: mount.routePrefix,
            cookies: { refreshCookiePath: encodeURI(`/${mount.routePrefix}`) }
          }),
      oauth: {
        google: {
          clientId: 'id',
          clientSecret: 'secret',
          callbackUrl: `https://${CENTRAL}${mount.at === '' ? '' : `/${mount.at}`}/oauth/google/callback${mount.callbackEnd ?? ''}`
        },
        centralCallback: { enabled: true, allowedHosts: [APP], ...central }
      }
    },
    {
      controllers: { auth: true, mfa: true, sessions: true, oauth: true },
      ...(router
        ? { hostImports: [RouterModule.register([{ path: mount.at, module: BymaxAuthModule }])] }
        : { beforeInit: (nest) => nest.setGlobalPrefix(mount.at) }),
      extraModuleProviders: [{ provide: BYMAX_AUTH_HOOKS, useValue: hooks }],
      mutateBuilder: (builder) => builder.overrideProvider(OAUTH_PLUGINS).useValue([plugin])
    }
  )
  return app
}

/** Starts the flow on the app host, finishes it at the central host, and follows the redirect to the path it names. */
async function followToTheHandoff(
  app: INestApplication,
  mountedAt: string,
  callbackEnd = ''
): Promise<{ path: string; res: request.Response }> {
  const started = await request(app.getHttpServer())
    .get(`/${mountedAt}/oauth/google`)
    .query({ tenantId: 'tenant-1' })
    .set('Host', APP)
  expect(started.status).toBe(302)
  const state = new URL(String(started.headers['location'])).searchParams.get('state') ?? ''

  const central = await request(app.getHttpServer())
    .get(`/${mountedAt}/oauth/google/callback${callbackEnd}`)
    .query({ code: 'c', state })
    .set('Host', CENTRAL)
  expect(central.status).toBe(302)

  const location = new URL(String(central.headers['location']))
  expect(location.origin).toBe(`http://${APP}`)
  const res = await request(app.getHttpServer())
    .get(location.pathname + location.search)
    .set('Host', APP)
    .set('Cookie', `oauth_state=${state}`)
  return { path: location.pathname, res }
}

describe('central OAuth callback under a global prefix (E2E)', () => {
  let app: INestApplication

  afterEach(async () => {
    await app?.close()
  })

  it('keeps the default when the library is mounted at exactly /<routePrefix>', async () => {
    app = await boot({ at: 'api/auth', routePrefix: 'api/auth' }, {})

    const { path, res } = await followToTheHandoff(app, 'api/auth')

    expect(path).toBe('/api/auth/oauth/handoff')
    expect(res.status).toBe(200)
    expect(
      [res.headers['set-cookie'] ?? []].flat().some((c) => c.startsWith('access_token='))
    ).toBe(true)
  })

  it('keeps `/<routePrefix>/oauth/handoff` for the default prefix, with nothing in front of it', async () => {
    app = await boot({ at: 'auth' }, {})

    const { path, res } = await followToTheHandoff(app, 'auth')

    expect(path).toBe('/auth/oauth/handoff')
    expect(res.status).toBe(200)
  })

  it('sends the browser to the handoffPath under setGlobalPrefix("api") alone, and the route opens the session', async () => {
    app = await boot({ at: 'api' }, { handoffPath: '/api/oauth/handoff' })

    const { path, res } = await followToTheHandoff(app, 'api')

    expect(path).toBe('/api/oauth/handoff')
    expect(res.status).toBe(200)
    expect(
      [res.headers['set-cookie'] ?? []].flat().some((c) => c.startsWith('access_token='))
    ).toBe(true)
  })

  it('reaches a route under a version segment and a second prefix', async () => {
    app = await boot({ at: 'api/v2' }, { handoffPath: '/api/v2/oauth/handoff' })

    const { path, res } = await followToTheHandoff(app, 'api/v2')

    expect(path).toBe('/api/v2/oauth/handoff')
    expect(res.status).toBe(200)
  })

  it('reaches a route mounted by RouterModule', async () => {
    app = await boot({ at: 'api/v1', via: 'router' }, { handoffPath: '/api/v1/oauth/handoff' })

    const { path, res } = await followToTheHandoff(app, 'api/v1')

    expect(path).toBe('/api/v1/oauth/handoff')
    expect(res.status).toBe(200)
  })

  it('serves the callback the host configured with a trailing slash, and the handoff is reached', async () => {
    app = await boot({ at: 'auth', callbackEnd: '/' }, {})

    const { path, res } = await followToTheHandoff(app, 'auth', '/')

    expect(path).toBe('/auth/oauth/handoff')
    expect(res.status).toBe(200)
  })

  it('redirects to the percent-encoded path of a non-ASCII route prefix, and the handoff answers 200', async () => {
    app = await boot({ at: 'autentica%C3%A7%C3%A3o', routePrefix: 'autenticação' }, {})

    const { path, res } = await followToTheHandoff(app, 'autentica%C3%A7%C3%A3o')

    expect(path).toBe('/autentica%C3%A7%C3%A3o/oauth/handoff')
    expect(res.status).toBe(200)
  })

  describe('the boot refusals, through registerAsync', () => {
    it.each([
      [
        'a path that is not a path',
        { handoffPath: 'api/oauth/handoff' },
        /handoffPath must be a path/
      ],
      ['a query', { handoffPath: '/api/oauth/handoff?x=1' }, /handoffPath must be a path/],
      ['a fragment', { handoffPath: '/api/oauth/handoff#x' }, /handoffPath must be a path/],
      ['an empty segment', { handoffPath: '/api//oauth/handoff' }, /handoffPath must be a path/],
      ['another route', { handoffPath: '/api/oauth/google' }, /must end in '\/oauth\/handoff'/],
      ['a value that is not text', { handoffPath: 42 }, /handoffPath must be a string/]
    ])('refuses %s', async (_name, central, message) => {
      await expect(boot({ at: 'api' }, central)).rejects.toThrow(message)
    })

    it('refuses setGlobalPrefix("api") alone with the default routePrefix, naming the path to write', async () => {
      await expect(boot({ at: 'api' }, {})).rejects.toThrow(
        /oauth\.google\.callbackUrl shows the controllers mounted at '\/api\/'[\s\S]*'\/api\/oauth\/handoff'/
      )
    })

    it('refuses a callbackUrl that ends in two slashes, which the router answers with 404', async () => {
      await expect(boot({ at: 'auth', callbackEnd: '//' }, {})).rejects.toThrow(
        /oauth\.google\.callbackUrl has an empty segment in its path '\/auth\/oauth\/google\/callback\/\/'[\s\S]*or set oauth\.centralCallback\.handoffPath/
      )
    })

    it('refuses a mount at the root with the default routePrefix', async () => {
      await expect(boot({ at: '' }, {})).rejects.toThrow(/mounted at '\/'[\s\S]*'\/oauth\/handoff'/)
    })

    it('refuses a RouterModule mount with the default routePrefix', async () => {
      await expect(boot({ at: 'api/v1', via: 'router' }, {})).rejects.toThrow(
        /mounted at '\/api\/v1\/'[\s\S]*'\/api\/v1\/oauth\/handoff'/
      )
    })
  })
})
