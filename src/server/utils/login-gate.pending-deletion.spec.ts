/**
 * @fileoverview The sign-in gates refuse an account whose deletion is scheduled, record the
 * refusal like any blocked sign-in, and still name a host block first.
 */

import type { Logger } from '@nestjs/common'

import { assertMaySignIn, linkAccount } from '../oauth/oauth-account'
import { assertMayLogin } from './login-gate'
import type { OAuthProfile } from '../interfaces/oauth-provider.interface'
import type { AuthUser, IUserRepository } from '../interfaces/user-repository.interface'
import type { LoginFailureReporter } from './login-failure'

const DUE = new Date('2030-01-01T00:00:00.000Z')
const OPTIONS = {
  blockedStatuses: ['BANNED'],
  emailVerification: { required: false, otpTtlSeconds: 600 }
}
const CONTEXT = { ip: '203.0.113.1', userAgent: 'jest', sanitizedHeaders: {} }

const row = (over: Partial<AuthUser>): AuthUser =>
  ({
    id: 'u1',
    status: 'ACTIVE',
    emailVerified: true,
    deletionScheduledAt: null,
    ...over
  }) as AuthUser

async function codeOf(run: () => unknown): Promise<{ code: string; details: unknown }> {
  try {
    await run()
  } catch (error) {
    const body = (
      error as { getResponse: () => { error: { code: string; details: unknown } } }
    ).getResponse().error
    return { code: body.code, details: body.details }
  }
  throw new Error('expected a refusal')
}

describe('assertMayLogin — scheduled deletion', () => {
  const emit = jest.fn()
  const reporter: Pick<LoginFailureReporter, 'emit'> = { emit }
  const failures = reporter as LoginFailureReporter

  beforeEach(() => emit.mockReset().mockResolvedValue(undefined))

  it('refuses with the due date and records the refusal as a blocked account', async () => {
    const refusal = await codeOf(() =>
      assertMayLogin(failures, OPTIONS, row({ deletionScheduledAt: DUE }), 't', 'a@b.c', CONTEXT)
    )
    expect(refusal).toEqual({
      code: 'auth.account_pending_deletion',
      details: { deleteAfter: DUE.toISOString() }
    })
    expect(emit).toHaveBeenCalledWith(
      { email: 'a@b.c', tenantId: 't', userId: 'u1', reason: 'account_blocked' },
      CONTEXT
    )
  })

  it('names the host block, not the deletion, when both apply', async () => {
    const refusal = await codeOf(() =>
      assertMayLogin(
        failures,
        OPTIONS,
        row({ status: 'BANNED', deletionScheduledAt: DUE }),
        't',
        'a@b.c',
        CONTEXT
      )
    )
    expect(refusal.code).toBe('auth.account_banned')
  })
})

describe('assertMaySignIn — scheduled deletion', () => {
  it('refuses a scheduled account on the OAuth and passwordless path', async () => {
    const refusal = await codeOf(() => assertMaySignIn(row({ deletionScheduledAt: DUE }), OPTIONS))
    expect(refusal.code).toBe('auth.account_pending_deletion')
  })
})

describe('linkAccount — scheduled deletion', () => {
  it('refuses before it writes a link onto an account pending deletion', async () => {
    const linkOAuth = jest.fn()
    const userRepo: Partial<IUserRepository> = { linkOAuth }
    const logger: Pick<Logger, 'log' | 'warn'> = { log: jest.fn(), warn: jest.fn() }
    const deps = { userRepo: userRepo as IUserRepository, logger: logger as Logger }
    const profile = { providerId: 'sub', email: 'a@b.c' } as OAuthProfile

    const refusal = await codeOf(() =>
      linkAccount(deps, 'google', profile, row({ deletionScheduledAt: DUE }), ['BANNED'])
    )

    expect(refusal.code).toBe('auth.account_pending_deletion')
    expect(linkOAuth).not.toHaveBeenCalled()
  })
})
