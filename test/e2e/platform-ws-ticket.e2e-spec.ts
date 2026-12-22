/**
 * @fileoverview The platform plane's single-use realtime ticket, minted and redeemed on the real app.
 *
 * `POST /platform/ws-ticket` mints a ticket bound to the administrator's session. The `wst:` keyspace
 * is shared between planes, so the redeeming side names the plane it serves and a ticket of the other
 * one is refused. The scenarios: one redemption only; a bare redeem (a dashboard gateway) refused;
 * logout and revoke-all each stop a ticket nobody redeemed yet; `WsJwtGuard`, a dashboard guard,
 * refuses it; the route itself refuses a token of another plane and a platform token whose MFA
 * challenge was not completed.
 *
 * @layer Test
 */

import { randomUUID } from 'node:crypto'

import { Reflector } from '@nestjs/core'
import { JwtService } from '@nestjs/jwt'
import request from 'supertest'

import { BYMAX_AUTH_OPTIONS } from '../../src/server/bymax-auth.constants'
import type { ResolvedOptions } from '../../src/server/config/resolved-options'
import { WsJwtGuard } from '../../src/server/guards/ws-jwt.guard'
import { AuthTokenVerifierService } from '../../src/server/services/auth-token-verifier.service'
import { PasswordService } from '../../src/server/services/password.service'
import { WsTicketService } from '../../src/server/services/ws-ticket.service'
import { bootstrapTestApp, expectAuthError, JWT_SECRET } from './setup'
import type { BootstrappedTestApp } from './setup'

const EMAIL = 'ws-admin@platform.test'
const PASSWORD = 'PlatformPass123!'

const refusedAs = (code: string): object => ({ response: { error: { code } } })

describe('platform WebSocket ticket (E2E)', () => {
  let boot: BootstrappedTestApp

  beforeEach(async () => {
    boot = await bootstrapTestApp(
      { platform: { enabled: true } },
      {
        controllers: { auth: true, mfa: true, passwordReset: true, sessions: true, platform: true }
      }
    )
    boot.platformRepo.seed({
      id: 'platform-admin-ws',
      email: EMAIL,
      name: 'Platform Tester',
      passwordHash: await boot.app.get(PasswordService).hash(PASSWORD),
      role: 'SUPER_ADMIN',
      status: 'active',
      mfaEnabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastLoginAt: null
    })
  })

  afterEach(async () => {
    await boot?.app.close()
  })

  /** Signs the administrator in and mints a ticket from that session. */
  async function ticket(): Promise<{ ticket: string; accessToken: string; refreshToken: string }> {
    const login = await request(boot.app.getHttpServer())
      .post('/platform/login')
      .send({ email: EMAIL, password: PASSWORD })
    const tokens = login.body as { accessToken: string; refreshToken: string }
    const minted = await request(boot.app.getHttpServer())
      .post('/platform/ws-ticket')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({})
    expect(minted.status).toBe(200)
    return { ...tokens, ticket: (minted.body as { ticket: string }).ticket }
  }

  /** Signs an access token with the claims a platform administrator's token carries, then some. */
  function signed(claims: Record<string, unknown>): string {
    return boot.app.get(JwtService).sign(
      {
        jti: randomUUID(),
        sub: 'platform-admin-ws',
        role: 'SUPER_ADMIN',
        epoch: 0,
        mfaEnabled: false,
        mfaVerified: false,
        ...claims
      },
      { secret: JWT_SECRET, expiresIn: '5m' }
    )
  }

  // Scenario: the route is called with an access token of another plane (a dashboard token).
  // Expected: 401 `auth.platform_auth_required`. Why: the platform guard tells a wrong plane from a
  // malformed token, and no ticket is minted for it.
  it('refuses a token of another plane with platform_auth_required', async () => {
    const res = await request(boot.app.getHttpServer())
      .post('/platform/ws-ticket')
      .set('Authorization', `Bearer ${signed({ type: 'dashboard', tenantId: 'tenant-1' })}`)
      .send({})

    expectAuthError(res, 'auth.platform_auth_required')
  })

  // Scenario: an administrator with MFA enabled holds a token issued before the challenge.
  // Expected: 403 `auth.mfa_required` and no ticket. Why: a ticket would outlive the challenge it skipped.
  it('refuses a token whose MFA challenge was not completed', async () => {
    const res = await request(boot.app.getHttpServer())
      .post('/platform/ws-ticket')
      .set(
        'Authorization',
        `Bearer ${signed({ type: 'platform', mfaEnabled: true, mfaVerified: false })}`
      )
      .send({})

    expectAuthError(res, 'auth.mfa_required')
  })

  // Scenario: the platform gateway redeems what the route minted. Expected: the administrator comes
  // back once, on the platform plane, and the second redemption is refused.
  it('redeems once for the platform plane and refuses the second redemption', async () => {
    const { ticket: raw } = await ticket()
    const service = boot.app.get(WsTicketService)

    const identity = await service.redeem(raw, undefined, { plane: 'platform' })

    expect(identity).toMatchObject({ sub: 'platform-admin-ws', plane: 'platform' })
    expect(identity.tenantId).toBeUndefined()
    await expect(service.redeem(raw, undefined, { plane: 'platform' })).rejects.toMatchObject(
      refusedAs('auth.token_invalid')
    )
  })

  // Scenario: a gateway that never heard of the platform plane redeems a platform ticket.
  // Expected: refused, and the ticket is spent. Why: the default plane is the dashboard.
  it('refuses a bare redeem of a platform ticket and spends it', async () => {
    const { ticket: raw } = await ticket()
    const service = boot.app.get(WsTicketService)

    await expect(service.redeem(raw)).rejects.toMatchObject(refusedAs('auth.token_invalid'))
    await expect(service.redeem(raw, undefined, { plane: 'platform' })).rejects.toMatchObject(
      refusedAs('auth.token_invalid')
    )
  })

  // Scenario: the session closes after the mint, by logout or by revoke-all, before anyone redeems.
  // Expected: the ticket is refused. Why: the ticket is bound to the session it was minted from.
  it.each([
    [
      'logout',
      (accessToken: string, refreshToken: string) => ({
        req: (b: BootstrappedTestApp) =>
          request(b.app.getHttpServer())
            .post('/platform/logout')
            .set('Authorization', `Bearer ${accessToken}`)
            .send({ refreshToken })
      })
    ],
    [
      'revoke-all',
      (accessToken: string) => ({
        req: (b: BootstrappedTestApp) =>
          request(b.app.getHttpServer())
            .delete('/platform/sessions')
            .set('Authorization', `Bearer ${accessToken}`)
      })
    ]
  ])('refuses an unredeemed ticket after %s', async (_name, closing) => {
    const minted = await ticket()
    const closed = await closing(minted.accessToken, minted.refreshToken).req(boot)
    expect([200, 204]).toContain(closed.status)

    await expect(
      boot.app.get(WsTicketService).redeem(minted.ticket, undefined, { plane: 'platform' })
    ).rejects.toMatchObject(refusedAs('auth.token_invalid'))
  })

  // Scenario: `WsJwtGuard` (a dashboard guard) is handed the platform ticket on an upgrade.
  // Expected: refused. Why: a platform administrator is not a tenant member.
  it('is refused by WsJwtGuard', async () => {
    const { ticket: raw } = await ticket()
    const guard = new WsJwtGuard(
      boot.app.get(AuthTokenVerifierService),
      boot.app.get(WsTicketService),
      boot.app.get<ResolvedOptions>(BYMAX_AUTH_OPTIONS),
      boot.app.get(Reflector)
    )
    const client = { handshake: { headers: {}, query: { ticket: raw } }, data: {} }
    const context = {
      getHandler: () => () => undefined,
      getClass: () => class {},
      switchToWs: () => ({ getClient: () => client })
    }

    await expect(guard.canActivate(context as never)).rejects.toMatchObject(
      refusedAs('auth.token_invalid')
    )
    expect(client.data).toStrictEqual({})
  })
})
