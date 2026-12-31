/**
 * @fileoverview {@link WsTicketService.redeem} under `enforceTenantBinding`.
 *
 * A ticket redeemed outside {@link WsJwtGuard} is held to the binding the guard applies when the
 * caller passes the upgrade request as `request`: the configured `tenantIdResolver` reads the
 * handshake, with the trusted-proxy rule for `X-Forwarded-Host`, and a snapshot of another tenant
 * is refused. Without `request` the binding cannot be applied, and that is said once.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { eventsReceived, expectEvent } from '../__tests__/log-events'
import { BYMAX_AUTH_OPTIONS, GUARDED_USER_REPOSITORY } from '../bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { TenantResolverRequest } from '../interfaces/auth-module-options.interface'
import type { WsTicketSnapshot } from '../interfaces/ws-ticket.interface'
import { AuthRedisService } from '../redis/auth-redis.service'
import type { HandshakeLike } from '../utils/handshake-request'
import { AccountStatusService } from './account-status.service'
import { AuthRevocationService } from './auth-revocation.service'
import { WsTicketService } from './ws-ticket.service'

const redis = { mintWsTicket: jest.fn(), redeemWsTicket: jest.fn() }
const userRepo = { findById: jest.fn() }
const revocation = { isAccessTokenRevoked: jest.fn() }
const accountStatus = { assertPlatformAccountUsable: jest.fn() }

/** The tenant each host serves; any other host resolves to nothing and is refused. */
const TENANT_OF_HOST: Record<string, string> = {
  'acme.example.com': 'tenant-9',
  'other.example.com': 'tenant-1'
}

const tenantIdResolver = jest.fn(async (req: TenantResolverRequest) => {
  const tenant = TENANT_OF_HOST[req.hostname ?? '']
  if (tenant === undefined) throw new Error('unknown host')
  return tenant
})

/** The proxy the host trusts to report `X-Forwarded-Host`. */
const PROXY = '10.0.0.2'
const isTrustedProxy = jest.fn((peer: string) => peer === PROXY)

/** A stored dashboard snapshot of `tenant-9`. */
function snapshot(): WsTicketSnapshot {
  return {
    sub: 'user-9',
    tenantId: 'tenant-9',
    role: 'MEMBER',
    status: 'ACTIVE',
    mfaEnabled: false,
    mfaVerified: false,
    jti: 'jti-9',
    epoch: 0
  }
}

/** A stored platform snapshot: it names its plane and no tenant. */
function platformSnapshot(): WsTicketSnapshot {
  const { tenantId: _tenantId, ...rest } = snapshot()
  return { ...rest, plane: 'platform' }
}

/** An upgrade request for `host`, optionally forwarded, from `peer`. */
function handshake(host: string, extra: Partial<HandshakeLike> = {}): HandshakeLike {
  return { headers: { host }, url: '/socket.io/?ticket=t', ...extra }
}

/** The warning a caller that omits `request` gets under the binding. */
const UNBOUND_WARNING =
  /enforceTenantBinding is on but no request was passed, so the tenant binding is not applied to this call\. Pass the handshake as `request`\./

/** Every warning the logger received, as text. */
function warnings(warn: jest.SpyInstance): string[] {
  return warn.mock.calls.map((call: unknown[]) => String(call[0]))
}

async function build(enforced: boolean): Promise<WsTicketService> {
  const module = await Test.createTestingModule({
    providers: [
      WsTicketService,
      { provide: AuthRedisService, useValue: redis },
      {
        provide: BYMAX_AUTH_OPTIONS,
        useValue: {
          blockedStatuses: ['SUSPENDED'],
          platform: { mfa: 'optional' },
          tenants: { mode: 'off' },
          enforceTenantBinding: enforced,
          tenantIdResolver,
          isTrustedProxy
        }
      },
      { provide: GUARDED_USER_REPOSITORY, useValue: userRepo },
      { provide: AuthRevocationService, useValue: revocation },
      { provide: AccountStatusService, useValue: accountStatus }
    ]
  }).compile()
  return module.get(WsTicketService)
}

describe('WsTicketService.redeem under enforceTenantBinding', () => {
  let service: WsTicketService
  let warn: jest.SpyInstance
  let error: jest.SpyInstance

  beforeEach(async () => {
    jest.clearAllMocks()
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {})
    redis.redeemWsTicket.mockResolvedValue(snapshot())
    revocation.isAccessTokenRevoked.mockResolvedValue(false)
    userRepo.findById.mockResolvedValue({ id: 'user-9', tenantId: 'tenant-9', status: 'ACTIVE' })
    service = await build(true)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  // The host the snapshot's tenant is served on: admitted, and the resolver saw that host.
  it('admits a ticket redeemed on the host of its tenant', async () => {
    await expect(
      service.redeem('t', undefined, { request: handshake('acme.example.com:443') })
    ).resolves.toStrictEqual(snapshot())
    expect(tenantIdResolver).toHaveBeenCalledWith(
      expect.objectContaining({ hostname: 'acme.example.com' })
    )
  })

  // Another tenant's host: refused as an invalid token, with its own reason, before the session
  // or the account is read. The ticket was consumed by the redemption itself.
  it('refuses a ticket redeemed on the host of another tenant', async () => {
    const caught = await service
      .redeem('t', undefined, { request: handshake('other.example.com') })
      .then(
        () => undefined,
        (err: unknown) => err
      )

    expect(caught).toBeInstanceOf(AuthException)
    expect(caught).toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.TOKEN_INVALID } }
    })
    expectEvent(warn, 'AUTH_WS_TICKET_REFUSED', { reason: 'tenant_binding' })
    expect(redis.redeemWsTicket).toHaveBeenCalledTimes(1)
    expect(revocation.isAccessTokenRevoked).not.toHaveBeenCalled()
    expect(userRepo.findById).not.toHaveBeenCalled()
  })

  // A resolver that cannot answer for the host refuses rather than admits.
  it('refuses when the resolver cannot answer for the host', async () => {
    await expect(
      service.redeem('t', undefined, { request: handshake('unknown.example.com') })
    ).rejects.toMatchObject({ response: { error: { code: AUTH_ERROR_CODES.TOKEN_INVALID } } })
    expectEvent(warn, 'AUTH_WS_TICKET_REFUSED', { reason: 'tenant_binding' })
  })

  // A registry that cannot answer is an outage the caller can retry, not a ticket to call invalid: the 503
  // reaches the caller, and the log says the lookup failed (an error: the caller is refused, not served
  // without it) rather than that the binding refused.
  it.each([
    ['the tenant registry', AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE],
    ['Redis', AUTH_ERROR_CODES.SERVICE_UNAVAILABLE]
  ] as const)(
    'rethrows an outage of %s and does not log a binding refusal',
    async (_name, code) => {
      tenantIdResolver.mockRejectedValueOnce(new AuthException(code))

      await expect(
        service.redeem('t', undefined, { request: handshake('acme.example.com') })
      ).rejects.toMatchObject({ response: { error: { code } } })

      expect(eventsReceived(error)).toEqual(['AUTH_STORE_FAILED'])
      expectEvent(error, 'AUTH_STORE_FAILED', {
        operation: 'tenant_binding_lookup',
        detail: '<error>'
      })
      expect(eventsReceived(warn)).toEqual([])
    }
  )

  // `X-Forwarded-Host` from a peer the host does not trust is the client choosing its own host:
  // the `Host` header stands, and it names another tenant.
  it('ignores a forwarded host sent by an untrusted peer', async () => {
    const spoofed = handshake('other.example.com', {
      headers: { host: 'other.example.com', 'x-forwarded-host': 'acme.example.com' },
      remoteAddress: '203.0.113.7'
    })

    await expect(service.redeem('t', undefined, { request: spoofed })).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.TOKEN_INVALID } }
    })
    expect(isTrustedProxy).toHaveBeenCalledWith('203.0.113.7')
  })

  // The same header from the trusted proxy is the host the client asked for, and it is honoured.
  it('honours a forwarded host sent by the trusted proxy', async () => {
    const forwarded = handshake('internal:8080', {
      headers: { host: 'internal:8080', 'x-forwarded-host': 'acme.example.com' },
      remoteAddress: PROXY
    })

    await expect(service.redeem('t', undefined, { request: forwarded })).resolves.toStrictEqual(
      snapshot()
    )
  })

  // A snapshot with no tenant has nothing to bind; the platform account is checked instead.
  it('keeps admitting a snapshot that names no tenant under the binding', async () => {
    redis.redeemWsTicket.mockResolvedValue(platformSnapshot())

    await expect(
      service.redeem('t', undefined, {
        plane: 'platform',
        request: handshake('other.example.com')
      })
    ).resolves.toStrictEqual(platformSnapshot())
    expect(tenantIdResolver).not.toHaveBeenCalled()
    expect(accountStatus.assertPlatformAccountUsable).toHaveBeenCalledWith('user-9')
  })

  // A caller bound by `expectedTenantId` has nothing to be told, whether or not it passed a request.
  it('does not warn when expectedTenantId binds the call', async () => {
    await expect(service.redeem('t', snapshot().tenantId)).resolves.toStrictEqual(snapshot())

    expect(warnings(warn).filter((line) => UNBOUND_WARNING.test(line))).toHaveLength(0)
  })

  // `requireTenant` still refuses that snapshot, whatever request comes with it.
  it('refuses a snapshot with no tenant when one is required', async () => {
    redis.redeemWsTicket.mockResolvedValue(platformSnapshot())

    await expect(
      service.redeem('t', undefined, {
        requireTenant: true,
        request: handshake('acme.example.com')
      })
    ).rejects.toMatchObject({ response: { error: { code: AUTH_ERROR_CODES.TOKEN_INVALID } } })
  })

  // Without `request` the binding is not applied: the call is admitted without request-derived
  // tenant binding, and one warning per service instance says so.
  it('admits without a request and says so once', async () => {
    await expect(service.redeem('t')).resolves.toStrictEqual(snapshot())
    await expect(service.redeem('t')).resolves.toStrictEqual(snapshot())

    expect(tenantIdResolver).not.toHaveBeenCalled()
    expect(warnings(warn).filter((line) => UNBOUND_WARNING.test(line))).toHaveLength(1)
  })

  // A snapshot with no tenant has no binding to miss, so it draws no warning.
  it('does not warn for a snapshot with no tenant', async () => {
    redis.redeemWsTicket.mockResolvedValue(platformSnapshot())

    await service.redeem('t', undefined, { plane: 'platform' })

    expect(warnings(warn).filter((line) => UNBOUND_WARNING.test(line))).toHaveLength(0)
  })

  // A caller that passes the request is never warned.
  it('does not warn a caller that passes the request', async () => {
    await service.redeem('t', undefined, { request: handshake('acme.example.com') })

    expect(warnings(warn).filter((line) => UNBOUND_WARNING.test(line))).toHaveLength(0)
    expect(eventsReceived(warn)).toHaveLength(0)
  })
})

describe('WsTicketService.redeem without enforceTenantBinding', () => {
  let warn: jest.SpyInstance

  beforeEach(() => {
    jest.clearAllMocks()
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
    redis.redeemWsTicket.mockResolvedValue(snapshot())
    revocation.isAccessTokenRevoked.mockResolvedValue(false)
    userRepo.findById.mockResolvedValue({ id: 'user-9', tenantId: 'tenant-9', status: 'ACTIVE' })
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  // Off, a request is read by nothing and a missing one draws no warning.
  it('neither binds nor warns', async () => {
    const service = await build(false)

    await expect(
      service.redeem('t', undefined, { request: handshake('other.example.com') })
    ).resolves.toStrictEqual(snapshot())
    await service.redeem('t')

    expect(tenantIdResolver).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
  })
})
