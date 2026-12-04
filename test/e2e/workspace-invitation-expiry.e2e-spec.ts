/**
 * @fileoverview A workspace invitation stops working when its lifetime ends, measured on a clock
 * that actually moves.
 *
 * The invitation's lifetime is `workspaces.invitationTtlSeconds`, 7 days by default. A spec that
 * only reads the configured number proves the number; these move the clock across the boundary and
 * show what every route that spends or reads a token answers on each side of it.
 *
 * @layer Test
 */

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import {
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import {
  bootstrapTestApp,
  expectAuthError,
  freezeClock,
  restoreClock,
  type BootstrappedTestApp
} from './setup'
import { memoryRepositories } from './workspace-memory-repositories'

const PASSWORD = 'SuperSecret123!'
const TOKEN_IN_MAIL = /[0-9a-f]{64}/
/** The default invitation lifetime, in milliseconds: 7 days. */
const LIFETIME_MS = 604_800 * 1000

interface Account {
  id: string
  authorization: string
}

describe('workspace invitation expiry (E2E)', () => {
  let boot: BootstrappedTestApp
  let app: INestApplication
  let repositories: ReturnType<typeof memoryRepositories>
  let sequence = 0

  beforeAll(async () => {
    repositories = memoryRepositories()
    boot = await bootstrapTestApp(
      {
        tokenDelivery: 'bearer',
        workspaces: {
          enabled: true,
          roles: { hierarchy: { owner: ['viewer'], viewer: [] }, ownerRole: 'owner' }
        }
      },
      {
        controllers: { auth: true, workspaces: true, workspaceInvitations: true },
        extraModuleProviders: [
          { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: repositories.workspaces },
          { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useValue: repositories.memberships }
        ]
      }
    )
    app = boot.app
  })

  afterEach(() => {
    restoreClock()
  })

  afterAll(async () => {
    await app.close()
  })

  /** A verified account signed up now, holding an access token issued at the current clock. */
  async function signUp(email: string): Promise<Account> {
    const res = await request(app.getHttpServer())
      .post('/register')
      .send({ email, password: PASSWORD, name: 'Person', tenantId: 'tenant-1' })
    const body = res.body as { accessToken: string; user: { id: string } }
    await boot.repo.updateEmailVerified({ id: body.user.id, tenantId: 'tenant-1', verified: true })
    return { id: body.user.id, authorization: `Bearer ${body.accessToken}` }
  }

  /** A fresh workspace, an invitation to `email` from its owner, and the token the mail carried. */
  async function invited(email: string): Promise<{ workspaceId: string; token: string }> {
    sequence += 1
    const owner = await signUp(`expiry-owner${sequence}@example.com`)
    const created = await request(app.getHttpServer())
      .post('/workspaces')
      .set('Authorization', owner.authorization)
      .send({ name: 'Team' })
    const workspaceId = (created.body as { id: string }).id
    await request(app.getHttpServer())
      .post(`/workspaces/${workspaceId}/invitations`)
      .set('Authorization', owner.authorization)
      .send({ email, role: 'viewer' })
      .expect(204)
    const mail = [...boot.email.sentEmails].reverse().find((sent) => sent.to === email)
    return { workspaceId, token: TOKEN_IN_MAIL.exec(mail?.html ?? '')?.[0] ?? '' }
  }

  function preview(token: string): request.Test {
    return request(app.getHttpServer()).post('/workspaces/invitations/preview').send({ token })
  }

  /*
   * Scenario: an invitation is sent on a frozen clock, which is then moved to one second before
   *   its 7-day lifetime ends.
   * Expected: the preview still answers 200 and an account the mail names can still accept it
   *   and become a member.
   * Why: the boundary has two sides; without this one, a token that expired at once would pass
   *   the other test as well.
   */
  it('accepts an invitation one second before its lifetime ends', async () => {
    // Arrange
    freezeClock()
    const sentAt = Date.now()
    sequence += 1
    const email = `expiry-before${sequence}@example.com`
    const { workspaceId, token } = await invited(email)
    jest.setSystemTime(sentAt + LIFETIME_MS - 1000)
    const invitee = await signUp(email)

    // Act
    const previewed = await preview(token)
    const accepted = await request(app.getHttpServer())
      .post('/workspaces/invitations/accept')
      .set('Authorization', invitee.authorization)
      .send({ token })

    // Assert
    expect(previewed.status).toBe(200)
    expect(accepted.status).toBe(200)
    const membership = await repositories.memberships.find({
      tenantId: 'tenant-1',
      workspaceId,
      userId: invitee.id
    })
    expect(membership?.role).toBe('viewer')
  })

  /*
   * Scenario: an invitation is sent on a frozen clock, which is then moved one second past its
   *   7-day lifetime; the invitee signs up only then, so their own access token is current.
   * Expected: the preview, the acceptance by the signed-in invitee and the acceptance that creates
   *   an account all answer `auth.invalid_invitation_token`, and the invitee is not a member.
   * Why: an invitation is a standing grant of access to anyone holding the mail; it must lapse on
   *   the clock, on every route that reads or spends it, and not only where the TTL is configured.
   */
  it('refuses an invitation one second after its lifetime ends on every route', async () => {
    // Arrange
    freezeClock()
    const sentAt = Date.now()
    sequence += 1
    const email = `expiry-after${sequence}@example.com`
    const { workspaceId, token } = await invited(email)
    jest.setSystemTime(sentAt + LIFETIME_MS + 1000)
    const invitee = await signUp(email)

    // Act
    const previewed = await preview(token)
    const accepted = await request(app.getHttpServer())
      .post('/workspaces/invitations/accept')
      .set('Authorization', invitee.authorization)
      .send({ token })
    const created = await request(app.getHttpServer())
      .post('/workspaces/invitations/accept-signup')
      .send({ token, name: 'New Person', password: PASSWORD })

    // Assert
    expectAuthError(previewed, 'auth.invalid_invitation_token')
    expectAuthError(accepted, 'auth.invalid_invitation_token')
    expectAuthError(created, 'auth.invalid_invitation_token')
    const membership = await repositories.memberships.find({
      tenantId: 'tenant-1',
      workspaceId,
      userId: invitee.id
    })
    expect(membership).toBeNull()
  })
})
