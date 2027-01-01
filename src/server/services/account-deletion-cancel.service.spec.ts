/**
 * Unit tests for {@link AccountDeletionCancelService}: the public proof a scheduled account gives
 * to withdraw its deletion.
 *
 * @layer Service
 */

import { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { dashboardLockoutSubject } from '../constants/tenant-email-subjects'
import { hmacSha256 } from '../crypto/secure-token'
import { AccountDeletionCancelService } from './account-deletion-cancel.service'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const REQ = { headers: { 'user-agent': 'ua' }, ip: '1.1.1.1', socket: {} } as never
const BODY = { email: ' A@B.co ', password: 'pw', tenantId: 'tenant-1' }

function row(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'user-1',
    tenantId: 'tenant-1',
    email: 'a@b.co',
    status: 'active',
    passwordHash: 'hash',
    mfaEnabled: false,
    ...over
  }
}

/** What `build` hands back: the service and every collaborator double. */
interface Built {
  service: AccountDeletionCancelService
  passwords: { compare: jest.Mock; compareDummy: jest.Mock }
  bruteForce: {
    isLockedOut: jest.Mock
    getRemainingLockoutSeconds: jest.Mock
    settleFailure: jest.Mock
    settleSuccess: jest.Mock
    resetFailures: jest.Mock
  }
  deletion: { cancel: jest.Mock }
  mfa: { proveCode: jest.Mock }
  repo: { findByEmail: jest.Mock; findById: jest.Mock }
  hooks: { onLockout: jest.Mock }
}

function build(
  found: Record<string, unknown> | null,
  over: {
    reread?: Record<string, unknown> | null
    compare?: (password: string, hash: string) => boolean
    locked?: boolean
    atLimit?: boolean
    mfa?: boolean
    gate?: { assertUsable: jest.Mock }
  } = {}
): Built {
  const passwords = {
    compare: jest.fn(async (p: string, h: string) => (over.compare ?? (() => true))(p, h)),
    compareDummy: jest.fn(async () => undefined)
  }
  const bruteForce = {
    isLockedOut: jest.fn(async () => over.locked ?? false),
    getRemainingLockoutSeconds: jest.fn(async () => 42),
    settleFailure: jest.fn(async () => ({ crossed: false, locked: false })),
    settleSuccess: jest.fn(async () => ({ locked: over.atLimit ?? false })),
    resetFailures: jest.fn(async () => undefined)
  }
  const repo = {
    findByEmail: jest.fn(async () => found),
    findById: jest.fn(async () => (over.reread === undefined ? found : over.reread))
  }
  const deletion = { cancel: jest.fn(async () => 'cancelled') }
  const mfa = { proveCode: jest.fn(async () => undefined) }
  const hooks = { onLockout: jest.fn() }
  const service = new AccountDeletionCancelService(
    { hmacKey: 'k', bruteForce: { windowSeconds: 900 }, tenants: { mode: 'off' } } as never,
    repo as never,
    passwords as never,
    bruteForce as never,
    deletion as never,
    hooks as never,
    null,
    over.mfa === false ? null : (mfa as never),
    (over.gate ?? null) as never
  )
  return { service, passwords, bruteForce, deletion, mfa, repo, hooks }
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  const err: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e
  )
  expect(err).toBeInstanceOf(AuthException)
  return JSON.stringify((err as AuthException).getResponse())
}

describe('AccountDeletionCancelService', () => {
  // Scenario: the right password on an account without a second factor. Expected: the deletion is
  // withdrawn for that account, the failure counter is reset and the address was canonicalized.
  it('cancels on the right password', async () => {
    const { service, deletion, bruteForce, repo } = build(row())

    await service.cancel(BODY, REQ)

    expect(repo.findByEmail).toHaveBeenCalledWith({ email: 'a@b.co', tenantId: 'tenant-1' })
    expect(bruteForce.resetFailures).toHaveBeenCalledTimes(1)
    expect(deletion.cancel).toHaveBeenCalledWith(
      { id: 'user-1', tenantId: 'tenant-1' },
      expect.objectContaining({ userId: 'user-1', tenantId: 'tenant-1' })
    )
  })

  // Scenario: every lockout call of the proof names the sign-in's own subject. Expected: the
  // identifier is the keyed hash of the tenant and the canonical address, so the cancel route and
  // POST /login lock and reset one bucket.
  it('uses the sign-in lockout subject for every lockout call', async () => {
    const subject = hmacSha256(dashboardLockoutSubject('tenant-1', 'a@b.co'), 'k')
    const ok = build(row())
    const bad = build(row(), { compare: () => false })

    await ok.service.cancel(BODY, REQ)
    await refusal(bad.service.cancel(BODY, REQ))

    expect(ok.bruteForce.isLockedOut).toHaveBeenCalledWith(subject)
    expect(ok.bruteForce.resetFailures).toHaveBeenCalledWith(subject)
    expect(bad.bruteForce.isLockedOut).toHaveBeenCalledWith(subject)
    expect(bad.bruteForce.settleFailure).toHaveBeenCalledWith(subject)
  })

  // Scenario: the right password arrives after another request settled the counter at the limit.
  // Expected: ACCOUNT_LOCKED, the failure counter is not reset and the deletion stays scheduled.
  it('refuses a right password that finds the account at the limit', async () => {
    const { service, bruteForce, deletion } = build(row(), { atLimit: true })

    const body = await refusal(service.cancel(BODY, REQ))

    expect(body).toContain(AUTH_ERROR_CODES.ACCOUNT_LOCKED)
    expect(bruteForce.settleSuccess).toHaveBeenCalledWith(expect.any(String), { reset: false })
    expect(bruteForce.resetFailures).not.toHaveBeenCalled()
    expect(deletion.cancel).not.toHaveBeenCalled()
  })

  // Scenario: the request carries no user agent and the service is built without its optional
  // collaborators. Expected: the proof still works.
  it('works for a request with no user agent and no optional collaborators', async () => {
    const { service, deletion } = build(row())
    const bare = new AccountDeletionCancelService(
      { hmacKey: 'k', bruteForce: { windowSeconds: 900 }, tenants: { mode: 'off' } } as never,
      { findByEmail: async () => row(), findById: async () => row() } as never,
      { compare: async () => true, compareDummy: async () => undefined } as never,
      {
        isLockedOut: async () => false,
        settleSuccess: async () => ({ locked: false }),
        resetFailures: async () => undefined
      } as never,
      deletion as never,
      hooksRefOf(null)
    )

    await bare.cancel(BODY, { headers: {}, ip: '1.1.1.1', socket: {} } as never)
    await service.cancel(BODY, REQ)

    expect(deletion.cancel).toHaveBeenCalledTimes(2)
  })

  // Scenario: a banned account that is scheduled, with the right proof. Expected: it cancels; the
  // service never looks at the status.
  it('cancels a banned account', async () => {
    const { service, deletion } = build(row({ status: 'banned' }))

    await service.cancel(BODY, REQ)

    expect(deletion.cancel).toHaveBeenCalledTimes(1)
  })

  // Scenario: unknown address, no password hash, a foreign tenant's row, a wrong password. Expected:
  // every one answers invalid_credentials, counts one failure and runs one hash derivation.
  it.each([
    ['an unknown address', null, undefined],
    ['an account with no hash', row({ passwordHash: null }), undefined],
    ['a foreign tenant row', row({ tenantId: 'tenant-2' }), undefined],
    ['a wrong password', row(), { compare: () => false }]
  ])('answers %s alike', async (_name, found, over) => {
    const { service, passwords, bruteForce, deletion } = build(found, over)

    const body = await refusal(service.cancel(BODY, REQ))

    expect(body).toContain(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
    expect(passwords.compare.mock.calls.length + passwords.compareDummy.mock.calls.length).toBe(1)
    expect(bruteForce.settleFailure).toHaveBeenCalledTimes(1)
    expect(bruteForce.resetFailures).not.toHaveBeenCalled()
    expect(deletion.cancel).not.toHaveBeenCalled()
  })

  // Scenario: the address is locked. Expected: account_locked before any hash and nothing read.
  it('refuses a locked address before any hash', async () => {
    const { service, passwords, repo, hooks } = build(row(), { locked: true })

    const body = await refusal(service.cancel(BODY, REQ))

    expect(body).toContain(AUTH_ERROR_CODES.ACCOUNT_LOCKED)
    expect(body).toContain('42')
    expect(passwords.compare).not.toHaveBeenCalled()
    expect(passwords.compareDummy).not.toHaveBeenCalled()
    expect(repo.findByEmail).not.toHaveBeenCalled()
    expect(hooks.onLockout).not.toHaveBeenCalled()
  })

  // Scenario: the address is locked, and the password is wrong. Expected: each refusal writes its
  // own warning for the dashboard plane, and nothing else about the account.
  it.each([
    ['a locked address', { locked: true }, 'AUTH_LOGIN_LOCKED'],
    ['a wrong password', { compare: () => false }, 'AUTH_LOGIN_INVALID_CREDENTIALS']
  ])('writes the sign-in warning for %s', async (_name, over, event) => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const { service } = build(row(), over)

    await refusal(service.cancel(BODY, REQ))

    expect(warn).toHaveBeenCalledWith({
      plane: 'dashboard',
      event,
      message: expect.any(String)
    })
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/a@b\.co|user-1|tenant-1/)
    warn.mockRestore()
  })

  // Scenario: the request carries no user-agent header. Expected: the hook context holds an empty
  // string, which the account service passes on to its hooks.
  it('hands an empty user agent to the context when the header is absent', async () => {
    const { service, deletion } = build(row())

    await service.cancel(BODY, { headers: {}, ip: '1.1.1.1', socket: {} } as never)

    expect(deletion.cancel).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ userAgent: '' })
    )
  })

  // Scenario: a reset replaced the hash while the comparison ran, or the row vanished. Expected:
  // the re-read judges it again: the old password no longer passes.
  it.each([
    ['the row vanished', null],
    ['the hash was replaced and the password no longer matches', row({ passwordHash: 'new' })]
  ])('judges the row again after the derivation: %s', async (_name, reread) => {
    const { service, passwords, deletion } = build(row(), { reread })
    passwords.compare.mockResolvedValueOnce(true).mockResolvedValueOnce(false)

    const body = await refusal(service.cancel(BODY, REQ))

    expect(body).toContain(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
    expect(deletion.cancel).not.toHaveBeenCalled()
  })

  describe('what the log records', () => {
    const logged = (): jest.SpyInstance => jest.spyOn(Logger.prototype, 'log').mockImplementation()
    const events = (spy: jest.SpyInstance): unknown[] =>
      spy.mock.calls
        .map(([line]) => line as { event?: string })
        .filter((l) => l.event?.startsWith('AUTH_ACCOUNT_DELETION_CANCEL'))

    afterEach(() => jest.restoreAllMocks())

    const names = (spy: jest.SpyInstance): unknown[] =>
      events(spy).map((l) => (l as { event?: string }).event)

    // Scenario: the proof is complete, and there was nothing to cancel. Expected: both lines, each
    // naming the tenant and the account, none naming the address, and the same for a real cancel.
    it.each([['cancelled'], ['not_scheduled']])('logs a complete proof (%s)', async (outcome) => {
      const spy = logged()
      const { service, deletion } = build(row())
      deletion.cancel.mockResolvedValueOnce(outcome)

      await service.cancel(BODY, REQ)

      expect(events(spy)).toEqual([
        expect.objectContaining({
          event: 'AUTH_ACCOUNT_DELETION_CANCEL_PASSWORD_ACCEPTED',
          tenantId: 'tenant-1',
          userId: 'user-1'
        }),
        expect.objectContaining({
          event: 'AUTH_ACCOUNT_DELETION_CANCEL_PROVED',
          tenantId: 'tenant-1',
          userId: 'user-1'
        })
      ])
      expect(JSON.stringify(spy.mock.calls)).not.toContain('a@b.co')
    })

    // Scenario: the password matched and the second factor is missing, wrong or locked, the case
    // of someone who holds the password and is trying codes. Expected: the accepted password is
    // logged with the account, there is no "proved" line, and the address stays out.
    it.each([
      ['a missing code', undefined, undefined],
      ['a wrong code', '000000', AUTH_ERROR_CODES.MFA_INVALID_CODE],
      ['a locked challenge', '000000', AUTH_ERROR_CODES.ACCOUNT_LOCKED]
    ])('logs an accepted password answered with %s', async (_name, mfaCode, rejection) => {
      const spy = logged()
      const { service, mfa } = build(row({ mfaEnabled: true }))
      if (rejection !== undefined) mfa.proveCode.mockRejectedValueOnce(new AuthException(rejection))

      await refusal(service.cancel({ ...BODY, mfaCode }, REQ))

      expect(events(spy)).toEqual([
        expect.objectContaining({
          event: 'AUTH_ACCOUNT_DELETION_CANCEL_PASSWORD_ACCEPTED',
          tenantId: 'tenant-1',
          userId: 'user-1'
        })
      ])
      expect(JSON.stringify(spy.mock.calls)).not.toContain('a@b.co')
    })

    // Scenario: the store fails when the failure counter is reset. Expected: the accepted password
    // was already logged, and the proof was not.
    it('logs an accepted password before the failure counter is reset', async () => {
      const spy = logged()
      const { service, bruteForce } = build(row())
      bruteForce.resetFailures.mockRejectedValueOnce(new Error('store down'))

      await expect(service.cancel(BODY, REQ)).rejects.toThrow('store down')

      expect(names(spy)).toEqual(['AUTH_ACCOUNT_DELETION_CANCEL_PASSWORD_ACCEPTED'])
    })

    // Scenario: a wrong password. Expected: neither line, so a line always means an accepted password.
    it('logs neither line for a wrong password', async () => {
      const spy = logged()
      const { service } = build(row(), { compare: () => false })

      await refusal(service.cancel(BODY, REQ))

      expect(events(spy)).toEqual([])
    })
  })

  // Scenario: the tenant gate is wired. Expected: the resolved tenant is shown to it, as sign-in does.
  it('tells the tenant gate which tenant the request resolved', async () => {
    const gate = { assertUsable: jest.fn(async () => undefined) }
    const { service } = build(row(), { gate })

    await service.cancel(BODY, REQ)

    expect(gate.assertUsable).toHaveBeenCalledWith('tenant-1')
  })

  describe('an account with a second factor', () => {
    // Scenario: the password is right and no code came. Expected: mfa_required, not counted.
    it.each([[undefined], [''], [null]])('asks for the code (%p)', async (mfaCode) => {
      const { service, bruteForce, deletion, mfa } = build(row({ mfaEnabled: true }))

      const body = await refusal(service.cancel({ ...BODY, mfaCode } as never, REQ))

      expect(body).toContain(AUTH_ERROR_CODES.MFA_REQUIRED)
      expect(bruteForce.settleFailure).not.toHaveBeenCalled()
      expect(bruteForce.resetFailures).toHaveBeenCalledTimes(1)
      expect(mfa.proveCode).not.toHaveBeenCalled()
      expect(deletion.cancel).not.toHaveBeenCalled()
    })

    // Scenario: the MFA service is not registered. Expected: mfa_required rather than a skip.
    it('refuses when no MFA service exists to judge the code', async () => {
      const { service, deletion } = build(row({ mfaEnabled: true }), { mfa: false })

      const body = await refusal(service.cancel({ ...BODY, mfaCode: '123456' }, REQ))

      expect(body).toContain(AUTH_ERROR_CODES.MFA_REQUIRED)
      expect(deletion.cancel).not.toHaveBeenCalled()
    })

    // Scenario: a wrong code. Expected: the MFA service refuses; no password failure is counted.
    it('leaves a wrong code to the MFA counter', async () => {
      const { service, mfa, bruteForce, deletion } = build(row({ mfaEnabled: true }))
      mfa.proveCode.mockRejectedValueOnce(new AuthException(AUTH_ERROR_CODES.MFA_INVALID_CODE))

      const body = await refusal(service.cancel({ ...BODY, mfaCode: '000000' }, REQ))

      expect(body).toContain(AUTH_ERROR_CODES.MFA_INVALID_CODE)
      expect(bruteForce.settleFailure).not.toHaveBeenCalled()
      expect(deletion.cancel).not.toHaveBeenCalled()
    })

    // Scenario: a valid code. Expected: it is proven for that account, then the cancel runs.
    it('cancels after a valid code', async () => {
      const { service, mfa, deletion } = build(row({ mfaEnabled: true }))

      await service.cancel({ ...BODY, mfaCode: '123456' }, REQ)

      expect(mfa.proveCode).toHaveBeenCalledWith('user-1', 'tenant-1', '123456')
      expect(deletion.cancel).toHaveBeenCalledTimes(1)
    })
  })
})
