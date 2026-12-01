/**
 * @fileoverview A workspace switch leaves the caller's tokens as they were.
 *
 * The active workspace is a stored preference, not a claim of the token, so switching must not
 * mint, rotate or clear a credential. The cookie suite proves it on the delivery mode where a new
 * token would arrive silently, in a `Set-Cookie` header; the bearer suite on the mode where it
 * would arrive in the body.
 *
 * @layer Test
 */

import request from 'supertest'

import {
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import type { BymaxAuthModuleOptions } from '../../src/server/interfaces/auth-module-options.interface'
import { bootstrapTestApp, type BootstrappedTestApp } from './setup'
import { memoryRepositories } from './workspace-memory-repositories'

const PASSWORD = 'SuperSecret123!'

interface Listed {
  items: { workspace: { id: string } }[]
  lastActiveWorkspaceId: string | null
}

/** Boots the auth and workspace routes over fresh in-memory repositories. */
async function boot(
  tokenDelivery: NonNullable<BymaxAuthModuleOptions['tokenDelivery']>
): Promise<BootstrappedTestApp> {
  const repositories = memoryRepositories()
  return bootstrapTestApp(
    {
      tokenDelivery,
      workspaces: {
        enabled: true,
        roles: { hierarchy: { owner: ['viewer'], viewer: [] }, ownerRole: 'owner' }
      }
    },
    {
      controllers: { auth: true, workspaces: true },
      extraModuleProviders: [
        { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: repositories.workspaces },
        { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useValue: repositories.memberships }
      ]
    }
  )
}

/** The `Set-Cookie` lines of a response, empty when it sent none. */
const setCookies = (res: request.Response): string[] =>
  [res.headers['set-cookie'] ?? []].flat().map(String)

const account = (email: string): object => ({
  email,
  password: PASSWORD,
  name: 'Switcher',
  tenantId: 'tenant-1'
})

describe('a workspace switch under cookie delivery (E2E)', () => {
  let app: BootstrappedTestApp

  beforeAll(async () => {
    app = await boot('cookie')
  })

  afterAll(async () => {
    await app.app.close()
  })

  /*
   * Scenario: a browser signs up under cookie delivery, creates two workspaces and switches from
   *   the one it is on to the other.
   * Expected: sign-up set cookies, so the check is not vacuous; the switch answers 204 with an
   *   empty body and no `Set-Cookie` header at all; the same cookie jar still reads `/me` and lists
   *   the second workspace as the active one.
   * Why: a switch changes a stored preference only; a token minted or cleared here would silently
   *   replace the session the browser holds.
   */
  it('answers a switch with no Set-Cookie and keeps the same cookies working', async () => {
    // Arrange
    const browser = request.agent(app.app.getHttpServer())
    const registered = await browser.post('/register').send(account('switch-cookie@example.com'))
    const first = (await browser.post('/workspaces').send({ name: 'First' })).body as { id: string }
    const second = (await browser.post('/workspaces').send({ name: 'Second' })).body as {
      id: string
    }
    await browser.post(`/workspaces/${first.id}/switch`).expect(204)

    // Act
    const switched = await browser.post(`/workspaces/${second.id}/switch`)

    // Assert
    expect(setCookies(registered).length).toBeGreaterThan(0)
    expect(switched.status).toBe(204)
    expect(switched.text).toBe('')
    expect(setCookies(switched)).toEqual([])
    expect((await browser.get('/me')).status).toBe(200)
    const listed = (await browser.get('/workspaces')).body as Listed
    expect(listed.lastActiveWorkspaceId).toBe(second.id)
  })
})

describe('a workspace switch under bearer delivery (E2E)', () => {
  let app: BootstrappedTestApp

  beforeAll(async () => {
    app = await boot('bearer')
  })

  afterAll(async () => {
    await app.app.close()
  })

  /*
   * Scenario: an account signs up under bearer delivery, creates a workspace and switches to it.
   * Expected: the switch answers 204 with an empty body and no `Set-Cookie`; the access token
   *   issued at sign-up still reads `/me` and the list names the workspace as the active one.
   * Why: under bearer delivery a new token would have to arrive in the body; there is none, so the
   *   token the client holds stays the one in use.
   */
  it('answers a switch with no body and keeps the same access token working', async () => {
    // Arrange
    const server = app.app.getHttpServer()
    const registered = await request(server)
      .post('/register')
      .send(account('switch-bearer@example.com'))
    const authorization = `Bearer ${(registered.body as { accessToken: string }).accessToken}`
    const created = await request(server)
      .post('/workspaces')
      .set('Authorization', authorization)
      .send({ name: 'Only' })
    const workspaceId = (created.body as { id: string }).id

    // Act
    const switched = await request(server)
      .post(`/workspaces/${workspaceId}/switch`)
      .set('Authorization', authorization)

    // Assert
    expect(switched.status).toBe(204)
    expect(switched.text).toBe('')
    expect(setCookies(switched)).toEqual([])
    expect((await request(server).get('/me').set('Authorization', authorization)).status).toBe(200)
    const listed = await request(server).get('/workspaces').set('Authorization', authorization)
    expect((listed.body as Listed).lastActiveWorkspaceId).toBe(workspaceId)
  })
})
