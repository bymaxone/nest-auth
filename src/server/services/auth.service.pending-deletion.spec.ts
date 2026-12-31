/**
 * @fileoverview AuthService — an account scheduled for deletion cannot renew or start a session.
 *
 * A scheduled deletion holds the account the way a ban does. Rotation ends every session and tells
 * the caller why, so a signed-in browser cannot keep renewing until the deletion runs, and the
 * password-less path refuses the account too. Kept apart from `auth.service.spec.ts`, which is
 * over the size limit.
 *
 * @layer Test
 */

import { AuthService } from './auth.service'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const DUE = new Date('2027-01-01T00:00:00.000Z')

function build(record: object) {
  const userRepo = { findById: jest.fn().mockResolvedValue(record) }
  const redis = { revokeSessionsAndBumpEpoch: jest.fn().mockResolvedValue(undefined) }
  const tokens = {
    reissueTokens: jest.fn().mockResolvedValue({
      session: { userId: 'u1', tenantId: 't1', role: 'member' },
      accessToken: 'new.access',
      rawRefreshToken: 'new-refresh'
    }),
    readEpoch: jest.fn().mockResolvedValue(0),
    issueTokens: jest.fn()
  }
  const options = Object.assign({} as ResolvedOptions, {
    blockedStatuses: ['BANNED'],
    emailVerification: { required: false, otpTtlSeconds: 600 },
    sessions: { enabled: false }
  })
  const service = new AuthService(
    options,
    userRepo as never,
    null,
    hooksRefOf(null),
    {} as never,
    tokens as never,
    {} as never,
    redis as never,
    {} as never,
    {} as never,
    {} as never
  )
  return { service, redis, tokens }
}

describe('AuthService for an account scheduled for deletion', () => {
  const scheduled = { id: 'u1', email: 'a@e.com', status: 'active', deletionScheduledAt: DUE }

  it('refuses the rotation and ends every session', async () => {
    const { service, redis } = build(scheduled)

    await expect(service.refresh('old-refresh', '1.2.3.4', 'Browser')).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.ACCOUNT_PENDING_DELETION } }
    })
    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledWith('u1', 't1', 'dashboard')
  })

  it('carries the stored due date in the refusal of a rotation', async () => {
    const { service } = build(scheduled)

    await expect(service.refresh('old-refresh', '1.2.3.4', 'Browser')).rejects.toMatchObject({
      response: {
        error: {
          code: AUTH_ERROR_CODES.ACCOUNT_PENDING_DELETION,
          details: { deleteAfter: DUE.toISOString() }
        }
      }
    })
  })

  it('refuses a password-less session', async () => {
    const { service, tokens } = build(scheduled)

    await expect(
      service.issueTokensForUserId('u1', 't1', '1.2.3.4', 'Browser')
    ).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.ACCOUNT_PENDING_DELETION } }
    })
    expect(tokens.issueTokens).not.toHaveBeenCalled()
  })
})
