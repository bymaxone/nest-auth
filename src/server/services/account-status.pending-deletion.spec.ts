/**
 * @fileoverview A scheduled deletion refuses an account on the per-request path: the status cache
 * stores the effective state, a host block still wins, and the cached answer carries no due date.
 */

import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_OPTIONS,
  GUARDED_PLATFORM_USER_REPOSITORY,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { PENDING_DELETION_STATUS_MARKER } from '../constants/pending-deletion'
import { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { AccountStatusService } from './account-status.service'

const REF = { userId: 'user-1', tenantId: 'tenant-1' } as const
const DUE = new Date('2030-01-01T00:00:00.000Z')

const redis = { get: jest.fn(), set: jest.fn(), del: jest.fn() }
const users = { findById: jest.fn() }

async function build(): Promise<AccountStatusService> {
  const module = await Test.createTestingModule({
    providers: [
      AccountStatusService,
      { provide: AuthRedisService, useValue: redis },
      { provide: GUARDED_USER_REPOSITORY, useValue: users },
      { provide: GUARDED_PLATFORM_USER_REPOSITORY, useValue: { findById: jest.fn() } },
      {
        provide: BYMAX_AUTH_OPTIONS,
        useValue: {
          hmacKey: 'k',
          userStatusCacheTtlSeconds: 60,
          blockedStatuses: ['BANNED'],
          emailVerification: { required: false }
        }
      }
    ]
  }).compile()
  return module.get(AccountStatusService)
}

/** The code and details a refusal carries. */
async function refusal(promise: Promise<unknown>): Promise<{ code: string; details: unknown }> {
  const thrown = await promise.catch((error: unknown) => error)
  const body = (thrown as AuthException).getResponse() as {
    error: { code: string; details: unknown }
  }
  return { code: body.error.code, details: body.error.details }
}

describe('AccountStatusService — a scheduled deletion', () => {
  let service: AccountStatusService

  beforeEach(async () => {
    jest.resetAllMocks()
    redis.set.mockResolvedValue(undefined)
    service = await build()
  })

  it('refuses a scheduled account read from the repository, and caches the marker, not the status', async () => {
    redis.get.mockResolvedValue(null)
    users.findById.mockResolvedValue({ id: 'user-1', status: 'ACTIVE', deletionScheduledAt: DUE })

    await expect(refusal(service.assertDashboardAccountUsable(REF))).resolves.toEqual({
      code: 'auth.account_pending_deletion',
      details: null
    })
    expect(redis.set).toHaveBeenCalledWith(
      expect.stringMatching(/^us:/),
      PENDING_DELETION_STATUS_MARKER,
      60
    )
  })

  it('refuses from the cached marker without reading the repository', async () => {
    redis.get.mockResolvedValue(PENDING_DELETION_STATUS_MARKER)

    await expect(refusal(service.assertDashboardAccountUsable(REF))).resolves.toMatchObject({
      code: 'auth.account_pending_deletion'
    })
    expect(users.findById).not.toHaveBeenCalled()
  })

  it('lets a host block win, and caches the blocked status itself', async () => {
    redis.get.mockResolvedValue(null)
    users.findById.mockResolvedValue({ id: 'user-1', status: 'BANNED', deletionScheduledAt: DUE })

    await expect(refusal(service.assertDashboardAccountUsable(REF))).resolves.toMatchObject({
      code: 'auth.account_banned'
    })
    expect(redis.set).toHaveBeenCalledWith(expect.stringMatching(/^us:/), 'BANNED', 60)
  })

  it('caches the plain status of an account with no scheduled deletion', async () => {
    redis.get.mockResolvedValue(null)
    users.findById.mockResolvedValue({ id: 'user-1', status: 'ACTIVE', deletionScheduledAt: null })

    await expect(service.assertDashboardAccountUsable(REF)).resolves.toBeUndefined()
    expect(redis.set).toHaveBeenCalledWith(expect.stringMatching(/^us:/), 'ACTIVE', 60)
  })

  it('refuses a scheduled account on the uncached read, with the due date', async () => {
    users.findById.mockResolvedValue({ id: 'user-1', status: 'ACTIVE', deletionScheduledAt: DUE })

    await expect(refusal(service.assertDashboardAccountUsableNow(REF))).resolves.toEqual({
      code: 'auth.account_pending_deletion',
      details: { deleteAfter: DUE.toISOString() }
    })
    expect(redis.get).not.toHaveBeenCalled()
  })
})
