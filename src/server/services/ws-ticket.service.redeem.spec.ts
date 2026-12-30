/**
 * @fileoverview What {@link WsTicketService.redeem} checks beyond the minting token's revocation:
 * the token's expiry, the tenant the caller expects and the account as it stands now.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { expectEvent } from '../__tests__/log-events'
import { BYMAX_AUTH_OPTIONS, GUARDED_USER_REPOSITORY } from '../bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { WsTicketSnapshot } from '../interfaces/ws-ticket.interface'
import { AuthRedisService } from '../redis/auth-redis.service'
import { AccountStatusService } from './account-status.service'
import { AuthRevocationService } from './auth-revocation.service'
import { WsTicketService } from './ws-ticket.service'

const NOW_MS = 1_700_000_000_000
const NOW_SECONDS = NOW_MS / 1000

const redis = { mintWsTicket: jest.fn(), redeemWsTicket: jest.fn() }
const userRepo = { findById: jest.fn() }
const revocation = { isAccessTokenRevoked: jest.fn() }
const accountStatus = { assertPlatformAccountUsable: jest.fn() }

/** A stored dashboard snapshot. */
function snapshot(overrides: Partial<WsTicketSnapshot> = {}): WsTicketSnapshot {
  return {
    sub: 'user-9',
    tenantId: 'tenant-9',
    role: 'MEMBER',
    status: 'ACTIVE',
    mfaEnabled: false,
    mfaVerified: false,
    jti: 'jti-9',
    epoch: 0,
    ...overrides
  }
}

/** A stored platform snapshot: it names its plane and no tenant. */
function platformSnapshot(): WsTicketSnapshot {
  const { tenantId: _tenantId, ...rest } = snapshot()
  return { ...rest, plane: 'platform' }
}

const mockPlatformOptions = { mfa: 'optional' as 'optional' | 'required' }

const refusedAs = (code: string): object => ({ response: { error: { code } } })

describe('WsTicketService.redeem against the present', () => {
  let service: WsTicketService
  let warn: jest.SpyInstance

  beforeEach(async () => {
    jest.resetAllMocks()
    mockPlatformOptions.mfa = 'optional'
    jest.spyOn(Date, 'now').mockReturnValue(NOW_MS)
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
    redis.redeemWsTicket.mockResolvedValue(snapshot())
    revocation.isAccessTokenRevoked.mockResolvedValue(false)
    userRepo.findById.mockResolvedValue({ id: 'user-9', tenantId: 'tenant-9', status: 'ACTIVE' })

    const module = await Test.createTestingModule({
      providers: [
        WsTicketService,
        { provide: AuthRedisService, useValue: redis },
        {
          provide: BYMAX_AUTH_OPTIONS,
          useValue: {
            blockedStatuses: ['SUSPENDED'],
            platform: mockPlatformOptions,
            tenants: { mode: 'off' }
          }
        },
        { provide: GUARDED_USER_REPOSITORY, useValue: userRepo },
        { provide: AuthRevocationService, useValue: revocation },
        { provide: AccountStatusService, useValue: accountStatus }
      ]
    }).compile()
    service = module.get(WsTicketService)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  // The ticket was minted by an account in good standing; the socket is opened on what the
  // account is now, because nothing revalidates it afterwards.
  it('refuses an account blocked after the ticket was minted, naming the status', async () => {
    userRepo.findById.mockResolvedValue({ id: 'user-9', tenantId: 'tenant-9', status: 'SUSPENDED' })

    await expect(service.redeem('t')).rejects.toMatchObject(
      refusedAs(AUTH_ERROR_CODES.ACCOUNT_SUSPENDED)
    )
    expectEvent(warn, 'AUTH_WS_TICKET_REFUSED', { reason: 'account_blocked' }, ['user-9'])
  })

  it('refuses an account that is gone', async () => {
    userRepo.findById.mockResolvedValue(null)

    await expect(service.redeem('t')).rejects.toMatchObject(
      refusedAs(AUTH_ERROR_CODES.TOKEN_INVALID)
    )
    expectEvent(warn, 'AUTH_WS_TICKET_REFUSED', { reason: 'account_gone' }, ['user-9'])
  })

  it('reads the account of the snapshot in the tenant of the snapshot', async () => {
    await service.redeem('t')

    expect(userRepo.findById).toHaveBeenCalledWith({ id: 'user-9', tenantId: 'tenant-9' })
    expect(accountStatus.assertPlatformAccountUsable).not.toHaveBeenCalled()
  })

  it('surfaces a repository failure as itself', async () => {
    userRepo.findById.mockRejectedValue(new Error('database down'))

    await expect(service.redeem('t')).rejects.toThrow('database down')
    expect(warn).not.toHaveBeenCalled()
  })

  it('checks a snapshot with no tenant against the platform account', async () => {
    redis.redeemWsTicket.mockResolvedValue(platformSnapshot())
    accountStatus.assertPlatformAccountUsable.mockRejectedValue(
      new AuthException(AUTH_ERROR_CODES.ACCOUNT_BANNED)
    )

    await expect(service.redeem('t', undefined, { plane: 'platform' })).rejects.toMatchObject(
      refusedAs(AUTH_ERROR_CODES.ACCOUNT_BANNED)
    )
    expect(accountStatus.assertPlatformAccountUsable).toHaveBeenCalledWith('user-9')
    expect(userRepo.findById).not.toHaveBeenCalled()
  })

  // Scenario: a caller redeems a ticket of the other plane than the one it serves, or asks for a
  // contradictory one, or names a plane that does not exist. Expected: refused as an unknown ticket with
  // the `plane` reason, ticket consumed, and nothing read for it. Why: `wst:` is one keyspace for both
  // planes, so a host that never heard of platform tickets (a bare `redeem`) must not be handed one.
  it.each([
    ['a bare call on a platform ticket', platformSnapshot(), undefined],
    ['a dashboard call on a platform ticket', platformSnapshot(), { plane: 'dashboard' as const }],
    ['a tenant required of a platform ticket', platformSnapshot(), { requireTenant: true }],
    ['a platform call on a dashboard ticket', snapshot(), { plane: 'platform' as const }],
    [
      'a tenant required on the platform plane, platform ticket',
      platformSnapshot(),
      { plane: 'platform' as const, requireTenant: true }
    ],
    [
      'a tenant required on the platform plane, dashboard ticket',
      snapshot(),
      { plane: 'platform' as const, requireTenant: true }
    ],
    ['an unknown plane on a platform ticket', platformSnapshot(), { plane: 'admin' as never }],
    ['an unknown plane on a dashboard ticket', snapshot(), { plane: 'admin' as never }]
  ])('refuses %s before any read', async (_label, stored, options) => {
    redis.redeemWsTicket.mockResolvedValue(stored)

    await expect(service.redeem('t', undefined, options)).rejects.toMatchObject(
      refusedAs(AUTH_ERROR_CODES.TOKEN_INVALID)
    )
    expect(redis.redeemWsTicket).toHaveBeenCalledTimes(1)
    expectEvent(warn, 'AUTH_WS_TICKET_REFUSED', { reason: 'plane' })
    expect(revocation.isAccessTokenRevoked).not.toHaveBeenCalled()
    expect(accountStatus.assertPlatformAccountUsable).not.toHaveBeenCalled()
    expect(userRepo.findById).not.toHaveBeenCalled()
  })

  it.each([
    [{ plane: 'platform' as const }],
    [{ plane: 'platform' as const, requireTenant: false }]
  ])('checks the platform account of a platform ticket under %p', async (options) => {
    redis.redeemWsTicket.mockResolvedValue(platformSnapshot())

    await service.redeem('t', undefined, options)

    expect(accountStatus.assertPlatformAccountUsable).toHaveBeenCalledWith('user-9')
  })

  // Scenario: platform.mfa is 'required' and the platform snapshot says the administrator never
  // enrolled. Expected: refused with auth.mfa_enrollment_required after the account check passed.
  it('refuses an unenrolled platform snapshot under required', async () => {
    mockPlatformOptions.mfa = 'required'
    redis.redeemWsTicket.mockResolvedValue(platformSnapshot())

    await expect(service.redeem('t', undefined, { plane: 'platform' })).rejects.toMatchObject(
      refusedAs(AUTH_ERROR_CODES.MFA_ENROLLMENT_REQUIRED)
    )
    expect(accountStatus.assertPlatformAccountUsable).toHaveBeenCalledWith('user-9')
    expectEvent(warn, 'AUTH_WS_TICKET_REFUSED', { reason: 'mfa_enrollment_required' })
  })

  // Scenario: the same policy, a blocked unenrolled administrator. Expected: the status code first.
  it('gives a blocked platform snapshot the status code before the enrolment one', async () => {
    mockPlatformOptions.mfa = 'required'
    redis.redeemWsTicket.mockResolvedValue(platformSnapshot())
    accountStatus.assertPlatformAccountUsable.mockRejectedValue(
      new AuthException(AUTH_ERROR_CODES.ACCOUNT_BANNED)
    )

    await expect(service.redeem('t', undefined, { plane: 'platform' })).rejects.toMatchObject(
      refusedAs(AUTH_ERROR_CODES.ACCOUNT_BANNED)
    )
  })

  // Scenario: 'required' and an enrolled platform snapshot. Expected: redeemed.
  it('admits an enrolled platform snapshot under required', async () => {
    mockPlatformOptions.mfa = 'required'
    redis.redeemWsTicket.mockResolvedValue({ ...platformSnapshot(), mfaEnabled: true })

    await expect(service.redeem('t', undefined, { plane: 'platform' })).resolves.toBeDefined()
  })

  // Scenario: 'required' and a dashboard snapshot without MFA. Expected: unchanged, redeemed. Why:
  // the policy is the platform's; the dashboard plane has its own and this option does not touch it.
  it('leaves a dashboard ticket alone under required', async () => {
    mockPlatformOptions.mfa = 'required'

    await expect(service.redeem('t')).resolves.toBeDefined()
  })

  it.each([[{}], [{ plane: 'dashboard' as const }], [undefined]])(
    'serves the dashboard plane under %p',
    async (options) => {
      await service.redeem('t', undefined, options)

      expect(revocation.isAccessTokenRevoked).toHaveBeenCalledWith(expect.anything(), 'dashboard')
    }
  )

  // Scenario: records whose plane cannot be told or contradicts their tenant. Expected: refused as an
  // unknown ticket, with the `plane` reason and nothing read for them. Why: "no tenant" alone does not
  // say a record was minted for the platform, and a record naming both planes is not one this library wrote.
  it.each([
    ['no plane and no tenant', { ...platformSnapshot(), plane: undefined }],
    ['no plane and an empty tenant', snapshot({ tenantId: '' })],
    ['the platform plane with a tenant', snapshot({ plane: 'platform' })],
    ['the dashboard plane with no tenant', { ...platformSnapshot(), plane: 'dashboard' as const }]
  ])('refuses a record with %s before any read', async (_label, stored) => {
    redis.redeemWsTicket.mockResolvedValue(stored)

    await expect(service.redeem('t')).rejects.toMatchObject(
      refusedAs(AUTH_ERROR_CODES.TOKEN_INVALID)
    )
    expectEvent(warn, 'AUTH_WS_TICKET_REFUSED', { reason: 'plane' })
    expect(revocation.isAccessTokenRevoked).not.toHaveBeenCalled()
    expect(accountStatus.assertPlatformAccountUsable).not.toHaveBeenCalled()
    expect(userRepo.findById).not.toHaveBeenCalled()
  })

  // Scenario: a record written by another backend with a tenant and no plane. Expected: a dashboard
  // ticket, checked on the dashboard plane. Why: rust-auth writes no plane today.
  it('treats a record with a tenant and no plane as a dashboard ticket', async () => {
    redis.redeemWsTicket.mockResolvedValue(snapshot())

    await service.redeem('t')

    expect(revocation.isAccessTokenRevoked).toHaveBeenCalledWith(expect.anything(), 'dashboard')
    expect(userRepo.findById).toHaveBeenCalledWith({ id: 'user-9', tenantId: 'tenant-9' })
  })

  // Scenario: a platform record. Expected: revocation is asked on the platform plane and the
  // administrator, not a tenant user, is checked.
  it('asks the platform plane about a platform record', async () => {
    redis.redeemWsTicket.mockResolvedValue(platformSnapshot())

    await service.redeem('t', undefined, { plane: 'platform' })

    expect(revocation.isAccessTokenRevoked).toHaveBeenCalledWith(expect.anything(), 'platform')
    expect(userRepo.findById).not.toHaveBeenCalled()
  })

  it('admits a snapshot with a tenant when one is required', async () => {
    await expect(service.redeem('t', undefined, { requireTenant: true })).resolves.toStrictEqual(
      snapshot()
    )
  })

  it.each([
    ['ended a second ago', NOW_SECONDS - 1],
    ['ends now', NOW_SECONDS]
  ])('refuses a snapshot whose token %s', async (_label, exp) => {
    redis.redeemWsTicket.mockResolvedValue(snapshot({ exp }))

    await expect(service.redeem('t')).rejects.toMatchObject(
      refusedAs(AUTH_ERROR_CODES.TOKEN_INVALID)
    )
    expectEvent(warn, 'AUTH_WS_TICKET_REFUSED', { reason: 'expired' })
  })

  it.each([
    ['a token with life left', { exp: NOW_SECONDS + 1 }],
    ['a snapshot written without exp', {}]
  ])('admits %s', async (_label, overrides) => {
    redis.redeemWsTicket.mockResolvedValue(snapshot(overrides))

    await expect(service.redeem('t')).resolves.toStrictEqual(snapshot(overrides))
  })

  it.each([
    ['another tenant', 'tenant-1', snapshot()],
    ['an empty expectation', '', snapshot()],
    ['a snapshot that names no tenant', 'tenant-9', platformSnapshot()]
  ])('refuses on %s', async (_label, expected, stored) => {
    redis.redeemWsTicket.mockResolvedValue(stored)

    await expect(service.redeem('t', expected)).rejects.toMatchObject(
      refusedAs(AUTH_ERROR_CODES.TOKEN_INVALID)
    )
    expectEvent(warn, 'AUTH_WS_TICKET_REFUSED', { reason: 'tenant_mismatch' })
  })

  it('admits the tenant the caller expects', async () => {
    await expect(service.redeem('t', 'tenant-9')).resolves.toStrictEqual(snapshot())
  })
})
