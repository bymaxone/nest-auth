/**
 * @fileoverview The creator keeps the event store's refusal apart from the account's own failures:
 * `provisionKeepingRefusal` returns it beside the account, `provision` raises it, and a retry finds the
 * account already there.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { expectEvent } from '../__tests__/log-events'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AccountCreator } from './account-creator'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

/** A creator over an in-memory row store and an append that answers as given. */
function build(append: jest.Mock) {
  const rows = new Map<string, Record<string, unknown>>()
  const userRepo = {
    findByEmail: jest.fn(({ email }: { email: string }) =>
      Promise.resolve(rows.get(email) ?? null)
    ),
    create: jest.fn((data: Record<string, unknown>) => {
      const row = {
        id: 'u1',
        status: 'pending',
        mfaEnabled: false,
        createdAt: new Date(0),
        ...data
      }
      rows.set(data.email as string, row)
      return Promise.resolve(row)
    })
  }
  const events = { settle: append }
  const creator = new AccountCreator(
    {
      options: {
        roles: { hierarchy: { MEMBER: [] } },
        emailVerification: { required: false, otpTtlSeconds: 600 }
      },
      userRepo,
      hooks: hooksRefOf(null),
      passwordService: { assertAcceptable: jest.fn(), hash: jest.fn(), compareDummy: jest.fn() },
      logger: new Logger('t'),
      events
    } as never,
    jest.fn().mockResolvedValue(undefined)
  )
  return { creator, userRepo }
}

const INPUT = { email: 'new@example.com', name: 'New User', tenantId: 't1' }

describe('AccountCreator when the register append is refused', () => {
  const refusal = new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)

  // Scenario: the row is created and the append refused. Expected: the refusal comes back beside the account.
  it('returns the refusal beside the account', async () => {
    const { creator, userRepo } = build(jest.fn().mockRejectedValue(refusal))

    const kept = await creator.provisionKeepingRefusal(INPUT)

    expect(kept.refusal).toBe(refusal)
    expect(kept.account.user.id).toBe('u1')
    expect(userRepo.create).toHaveBeenCalledTimes(1)
  })

  // Scenario: the same, through the public method. Expected: it raises the refusal after the row exists, and a
  // retry answers that the address is taken.
  it('raises the refusal from provision and a retry finds the address taken', async () => {
    const { creator } = build(jest.fn().mockRejectedValue(refusal))

    await expect(creator.provision(INPUT)).rejects.toBe(refusal)
    const retry: unknown = await creator.provision(INPUT).catch((e: unknown) => e)

    expect((retry as AuthException).getResponse()).toMatchObject({
      error: { code: AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS }
    })
  })

  // Scenario: the append is recorded. Expected: no refusal, and `provision` returns the account.
  it('has no refusal when the append succeeds', async () => {
    const { creator } = build(jest.fn().mockResolvedValue(undefined))

    expect((await creator.provisionKeepingRefusal(INPUT)).refusal).toBeUndefined()
    await expect(creator.provision({ ...INPUT, email: 'b@example.com' })).resolves.toMatchObject({
      user: { id: 'u1' }
    })
  })

  // Scenario: the row cannot be created. Expected: the failure is thrown, never returned as a refusal.
  it('throws a failure to create the row', async () => {
    const { creator, userRepo } = build(jest.fn().mockResolvedValue(undefined))
    userRepo.create.mockRejectedValue(refusal)

    await expect(creator.provisionKeepingRefusal(INPUT)).rejects.toBe(refusal)
  })
  const SAFE_USER = {
    id: 'u1',
    email: 'new@example.com',
    name: 'New User',
    tenantId: 't1'
  } as never

  // Scenario: an account exists and the append is refused. Expected: announceRegistration raises the refusal.
  it('raises the refusal from announceRegistration', async () => {
    const { creator } = build(jest.fn().mockRejectedValue(refusal))

    await expect(creator.announceRegistration(SAFE_USER, 't1', {} as never)).rejects.toBe(refusal)
  })

  // Scenario: the append is recorded. Expected: announceRegistration resolves without raising.
  it('resolves announceRegistration when the append is recorded', async () => {
    const { creator } = build(jest.fn().mockResolvedValue(undefined))

    await expect(
      creator.announceRegistration(SAFE_USER, 't1', {} as never)
    ).resolves.toBeUndefined()
  })

  // Scenario: an administrator provisions an account. Expected: the log line carries via 'admin', as the event does.
  it('logs an administrator-provisioned account with via admin', async () => {
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    const { creator } = build(jest.fn().mockResolvedValue(undefined))

    await creator.provision(INPUT)

    expectEvent(logSpy, 'AUTH_USER_REGISTERED', { userId: 'u1', tenantId: 't1', via: 'admin' })
    logSpy.mockRestore()
  })

  // Scenario: a self-registration announces. Expected: the log line carries via 'password'.
  it('logs a self-registration with via password', async () => {
    const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    const { creator } = build(jest.fn().mockResolvedValue(undefined))

    await creator.announceRegistration(SAFE_USER, 't1', {} as never)

    expectEvent(logSpy, 'AUTH_USER_REGISTERED', { userId: 'u1', tenantId: 't1', via: 'password' })
    logSpy.mockRestore()
  })
})
