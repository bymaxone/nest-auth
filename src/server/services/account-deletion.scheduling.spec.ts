/**
 * Unit tests for the scheduled path of {@link AccountDeletionService}: `deleteAccount` with a grace
 * period, `cancel` and `finalizeDue`.
 *
 * @layer Service
 */

import { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { HookContext } from '../interfaces/auth-hooks.interface'
import { revokeEverySession as revokeEverySession_ } from '../utils/session-revocation'
import { AccountDeletionService } from './account-deletion.service'

jest.mock('../utils/session-revocation', () => ({ revokeEverySession: jest.fn() }))

const revokeEverySession = jest.mocked(revokeEverySession_)

const CALLER = { sub: 'user-1', tenantId: 'tenant-1', sid: 'sid-1' }
const REF = { id: 'user-1', tenantId: 'tenant-1' }
const CONTEXT = { ip: '1.1.1.1', userAgent: 'ua', sanitizedHeaders: {} } as HookContext
const DAY = 24 * 60 * 60 * 1000

/** The log of calls in the order they happened, so a test can say what came before what. */
type Calls = string[]

function user(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'user-1',
    tenantId: 'tenant-1',
    email: 'a@b.co',
    status: 'active',
    passwordHash: 'h',
    deletionScheduledAt: null,
    deletionStartedAt: null,
    ...over
  }
}

/** The repository double: every write records its name in `calls`, and `over` replaces members. */
function buildRepo(
  row: Record<string, unknown> | null,
  calls: Calls,
  over: Record<string, unknown> = {}
): Record<string, jest.Mock> {
  return {
    findById: jest.fn(async () => row),
    delete: jest.fn(async () => {
      calls.push('delete')
    }),
    scheduleDeletion: jest.fn(async () => {
      calls.push('schedule')
      return 'scheduled'
    }),
    cancelScheduledDeletion: jest.fn(async () => {
      calls.push('clear')
      return 'cancelled'
    }),
    beginDeletion: jest.fn(async () => {
      calls.push('claim')
      return 'begun'
    }),
    ...over
  }
}

/** The hooks double. */
function buildHooks(): Record<string, jest.Mock> {
  return {
    beforeAccountDeletion: jest.fn(async () => ({ allowed: true })),
    afterAccountDeletion: jest.fn(),
    onAccountDeletionScheduled: jest.fn(),
    onAccountDeletionCancelled: jest.fn()
  }
}

function build(
  row: Record<string, unknown> | null,
  over: {
    repo?: Record<string, unknown>
    scan?: { rows: unknown[]; complete: boolean }
    graceDays?: number
    emailProvider?: unknown
    bare?: boolean
  } = {}
): {
  service: AccountDeletionService
  calls: Calls
  repo: Record<string, jest.Mock>
  hooks: Record<string, jest.Mock>
  events: { settle: jest.Mock }
  accountStatus: { invalidate: jest.Mock }
  memberships: { soleOwnedBlocking: jest.Mock; removeAllForUser: jest.Mock }
} {
  const calls: Calls = []
  revokeEverySession.mockReset()
  revokeEverySession.mockImplementation(async (_r, _h, _l, input: { reason: string }) => {
    calls.push(`revoke:${input.reason}`)
    return async () => undefined
  })
  const repo = buildRepo(row, calls, over.repo)
  const hooks = buildHooks()
  const events = { settle: jest.fn(async () => undefined) }
  const accountStatus = { invalidate: jest.fn(async () => void calls.push('drop-cache')) }
  const memberships = {
    soleOwnedBlocking: jest.fn(async () => over.scan ?? { rows: [], complete: true }),
    removeAllForUser: jest.fn(async () => undefined)
  }
  const service = new AccountDeletionService(
    { hmacKey: 'k', accountDeletion: { graceDays: over.graceDays ?? 7 } } as never,
    repo as never,
    {} as never,
    { assertReauthenticated: jest.fn(async () => undefined) } as never,
    accountStatus as never,
    { invalidate: jest.fn(async () => undefined) } as never,
    (over.bare ? null : hooks) as never,
    (over.bare ? undefined : memberships) as never,
    undefined,
    undefined,
    events as never,
    undefined,
    over.emailProvider as never
  )
  return { service, calls, repo: repo as never, hooks, events, accountStatus, memberships }
}

async function refusal(promise: Promise<unknown>): Promise<AuthException> {
  const error: unknown = await promise.then(
    () => undefined,
    (err: unknown) => err
  )
  expect(error).toBeInstanceOf(AuthException)
  return error as AuthException
}

function codeOf(err: AuthException): string {
  return (err.getResponse() as { error: { code: string } }).error.code
}

describe('AccountDeletionService, scheduled deletion', () => {
  beforeEach(() =>
    jest.useFakeTimers({ now: new Date('2030-01-01T00:00:00Z'), doNotFake: ['nextTick'] })
  )
  afterEach(() => jest.useRealTimers())

  describe('deleteAccount with a grace period', () => {
    // Scenario: an account with no workspaces is deleted with graceDays 7. Expected: the answer is
    // the due date, the row is not deleted, and every session ended before the date was written.
    it('schedules instead of deleting, ending the sessions first', async () => {
      const { service, calls, repo } = build(user())

      const answer = await service.deleteAccount(CALLER, 'pw', CONTEXT)

      expect(answer).toEqual({ deleteAfter: new Date(Date.now() + 7 * DAY) })
      expect(repo['delete']).not.toHaveBeenCalled()
      expect(repo['scheduleDeletion']).toHaveBeenCalledWith({
        ...REF,
        deleteAfter: new Date(Date.now() + 7 * DAY),
        expectedStatus: 'active'
      })
      expect(calls).toEqual([
        'revoke:all_sessions_revoked',
        'schedule',
        'drop-cache',
        'revoke:all_sessions_revoked'
      ])
    })

    // Scenario: an account is scheduled with memberships configured. Expected: no membership is
    // removed, since the account stays a member until the deletion runs.
    it('keeps the memberships when it schedules', async () => {
      const { service, memberships } = build(user())

      await service.deleteAccount(CALLER, 'pw', CONTEXT)

      expect(memberships.removeAllForUser).not.toHaveBeenCalled()
    })

    // Scenario: the account solely owns a workspace and the request names none. Expected: 409
    // last_owner with the blocking workspaces, and nothing written or revoked. Why: the check runs
    // before the date, with the plain request that carries no `workspaces`.
    it('refuses a sole owner before anything is written', async () => {
      const blocking = [{ id: 'ws-1', name: 'Acme', status: 'active' }]
      const { service, calls, repo } = build(user(), { scan: { rows: blocking, complete: true } })

      const err = await refusal(service.deleteAccount(CALLER, 'pw', CONTEXT))

      expect(codeOf(err)).toBe(AUTH_ERROR_CODES.LAST_OWNER)
      expect(JSON.stringify(err.getResponse())).toContain('ws-1')
      expect(repo['scheduleDeletion']).not.toHaveBeenCalled()
      expect(calls).toEqual([])
    })

    // Scenario: the sole-owner list is longer than a page. Expected: the refusal says more exist.
    it('flags more blocking workspaces than a page lists', async () => {
      const rows = Array.from({ length: 101 }, (_, i) => ({
        id: `ws-${i}`,
        name: `W${i}`,
        status: 'active'
      }))
      const { service } = build(user(), { scan: { rows, complete: true } })

      const err = await refusal(service.deleteAccount(CALLER, 'pw', CONTEXT))

      expect(codeOf(err)).toBe(AUTH_ERROR_CODES.LAST_OWNER)
      const { details } = (
        err.getResponse() as { error: { details: { workspaces: unknown[]; more: boolean } } }
      ).error
      expect(details.more).toBe(true)
      expect(details.workspaces).toHaveLength(100)
    })

    // Scenario: the sole-owner list fills a page exactly and the scan is complete. Expected: the
    // refusal lists them all and does not claim that more exist.
    it('does not flag more when the list fills a page exactly', async () => {
      const rows = Array.from({ length: 100 }, (_, i) => ({
        id: `ws-${i}`,
        name: `W${i}`,
        status: 'active'
      }))
      const { service } = build(user(), { scan: { rows, complete: true } })

      const err = await refusal(service.deleteAccount(CALLER, 'pw', CONTEXT))

      const { details } = (
        err.getResponse() as { error: { details: { workspaces: unknown[]; more: boolean } } }
      ).error
      expect(details.more).toBeUndefined()
      expect(details.workspaces).toHaveLength(100)
    })

    // Scenario: ending the sessions fails. Expected: the request fails and no date is written.
    it('writes no date when the first revocation fails', async () => {
      const { service, repo } = build(user())
      revokeEverySession.mockRejectedValueOnce(new Error('store down'))

      await expect(service.deleteAccount(CALLER, 'pw', CONTEXT)).rejects.toThrow('store down')

      expect(repo['scheduleDeletion']).not.toHaveBeenCalled()
    })

    // Scenario: the cache drop and the second revocation fail after the date was written.
    // Expected: the caller is still answered with the date, each failure on its own.
    it('answers with the date when the steps after the write fail', async () => {
      const { service, accountStatus, calls } = build(user())
      accountStatus.invalidate.mockRejectedValueOnce(new Error('cache down'))
      revokeEverySession.mockImplementationOnce(async (_r, _h, _l, input: { reason: string }) => {
        calls.push(`revoke:${input.reason}`)
        return async () => undefined
      })
      revokeEverySession.mockImplementationOnce(async (_r, _h, _l, input: { reason: string }) => {
        calls.push(`revoke:${input.reason}`)
        throw new Error('second revoke down')
      })

      const answer = await service.deleteAccount(CALLER, 'pw', CONTEXT)

      expect(answer?.deleteAfter).toEqual(new Date(Date.now() + 7 * DAY))
      expect(calls.filter((c) => c === 'revoke:all_sessions_revoked')).toHaveLength(2)
    })

    // Scenario: the request runs twice and the store says it was already scheduled. Expected: the
    // answer carries the STORED date, the sessions are still revoked, and no second notice, hook or
    // event goes out.
    it('answers a repeat with the stored date and announces nothing', async () => {
      const stored = new Date('2030-01-03T00:00:00Z')
      const sent = jest.fn()
      const { service, repo, hooks, events, calls } = build(user({ deletionScheduledAt: stored }), {
        emailProvider: { sendAccountDeletionScheduledNotification: sent }
      })
      repo['scheduleDeletion']?.mockResolvedValueOnce('already_scheduled')

      const answer = await service.deleteAccount(CALLER, 'pw', CONTEXT)

      expect(answer).toEqual({ deleteAfter: stored })
      expect(calls).toEqual(['revoke:all_sessions_revoked'])
      expect(sent).not.toHaveBeenCalled()
      expect(hooks['onAccountDeletionScheduled']).not.toHaveBeenCalled()
      expect(events.settle).not.toHaveBeenCalled()
    })

    // Scenario: already scheduled but the row holds no date. Expected: 409 account_state_conflict.
    it('refuses a repeat when the row holds no date', async () => {
      const { service, repo } = build(user())
      repo['scheduleDeletion']?.mockResolvedValueOnce('already_scheduled')

      const err = await refusal(service.deleteAccount(CALLER, 'pw', CONTEXT))

      expect(codeOf(err)).toBe(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
    })

    // Scenario: the status moved between the read and the write; then the account vanished.
    it.each([
      ['status_changed', AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT],
      ['not_found', AUTH_ERROR_CODES.TOKEN_INVALID]
    ])('maps %s to its own refusal', async (outcome, code) => {
      const { service, repo } = build(user())
      repo['scheduleDeletion']?.mockResolvedValueOnce(outcome)

      expect(codeOf(await refusal(service.deleteAccount(CALLER, 'pw', CONTEXT)))).toBe(code)
    })

    // Scenario: a first schedule. Expected: the hook, the event and the notice each fire once.
    it('announces a new schedule once', async () => {
      const sent = jest.fn()
      const { service, hooks, events } = build(user(), {
        emailProvider: { sendAccountDeletionScheduledNotification: sent }
      })

      await service.deleteAccount(CALLER, 'pw', CONTEXT)
      await jest.advanceTimersByTimeAsync(0)

      expect(hooks['onAccountDeletionScheduled']).toHaveBeenCalledTimes(1)
      expect(events.settle).toHaveBeenCalledTimes(1)
      expect(sent).toHaveBeenCalledTimes(1)
    })

    // Scenario: the event append never settles. Expected: the cache, the second revocation, the
    // notice and the hook have all happened by then, and the request is still waiting on the
    // append alone, so a record never runs before a sweep or a notice.
    it('has swept, mailed and told the host before an append that never settles', async () => {
      const sent = jest.fn()
      const { service, calls, hooks, events } = build(user(), {
        emailProvider: { sendAccountDeletionScheduledNotification: sent }
      })
      events.settle.mockImplementation(() => new Promise<never>(() => undefined))
      let answered = false

      void service.deleteAccount(CALLER, 'pw', CONTEXT).then(() => {
        answered = true
      })
      await jest.advanceTimersByTimeAsync(0)

      expect(events.settle).toHaveBeenCalledTimes(1)
      expect(calls).toEqual([
        'revoke:all_sessions_revoked',
        'schedule',
        'drop-cache',
        'revoke:all_sessions_revoked'
      ])
      expect(sent).toHaveBeenCalledTimes(1)
      expect(hooks['onAccountDeletionScheduled']).toHaveBeenCalledTimes(1)
      expect(answered).toBe(false)
    })

    // Scenario: the notice cannot be sent. Expected: the request is still answered with the date.
    it('answers with the date when the notice fails', async () => {
      const failing = jest.fn(async () => {
        throw new Error('smtp down')
      })
      const { service } = build(user(), {
        emailProvider: { sendAccountDeletionScheduledNotification: failing }
      })

      await expect(service.deleteAccount(CALLER, 'pw', CONTEXT)).resolves.toBeDefined()
      await jest.advanceTimersByTimeAsync(0)

      expect(failing).toHaveBeenCalledTimes(1)
    })

    // Scenario: the notice cannot be sent. Expected: the failure is written as a delivery event of
    // the scheduled-deletion kind, so an operator can see the account was never told.
    it('logs a notice that cannot be sent', async () => {
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
      const failing = jest.fn(async () => {
        throw new Error('smtp down')
      })
      const { service } = build(user(), {
        emailProvider: { sendAccountDeletionScheduledNotification: failing }
      })

      await service.deleteAccount(CALLER, 'pw', CONTEXT)
      await jest.advanceTimersByTimeAsync(0)

      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({ event: 'AUTH_DELIVERY_FAILED', kind: 'accountDeletionScheduled' })
      )
      error.mockRestore()
    })

    // Scenario: the row came back without the deletion columns. Expected: a clear error before
    // anything is written, because a date the library cannot read back would never be honoured.
    it('refuses a row read without the deletion columns', async () => {
      const { service, repo } = build(user({ deletionScheduledAt: undefined }))

      await expect(service.deleteAccount(CALLER, 'pw', CONTEXT)).rejects.toThrow(
        /deletionScheduledAt/
      )

      expect(repo['scheduleDeletion']).not.toHaveBeenCalled()
    })

    // Scenario: a host with no hooks and no workspace layer. Expected: the schedule still works.
    it('schedules with no hooks and no workspaces', async () => {
      const { service } = build(user(), { bare: true })

      await expect(service.deleteAccount(CALLER, 'pw', CONTEXT)).resolves.toBeDefined()
    })

    // Scenario: the repository lacks the method. Expected: an error that names it.
    it('names a missing port method', async () => {
      const { service } = build(user(), { repo: { scheduleDeletion: undefined } })

      await expect(service.deleteAccount(CALLER, 'pw', CONTEXT)).rejects.toThrow(/scheduleDeletion/)
    })

    // Scenario: the repository lacks the method. Expected: the error also says how to recover.
    it('tells a missing port method how to recover', async () => {
      const { service } = build(user(), { repo: { scheduleDeletion: undefined } })

      await expect(service.deleteAccount(CALLER, 'pw', CONTEXT)).rejects.toThrow(
        'implement it, or clear the scheduled rows before lowering accountDeletion.graceDays to 0.'
      )
    })

    // Scenario: only one of the two deletion columns is missing, either one. Expected: the same
    // refusal, and its text says what to return.
    it.each([
      ['deletionScheduledAt', { deletionScheduledAt: undefined }],
      ['deletionStartedAt', { deletionStartedAt: undefined }]
    ])('refuses a row without %s and says what to return', async (_name, over) => {
      const { service, repo } = build(user(over))

      await expect(service.deleteAccount(CALLER, 'pw', CONTEXT)).rejects.toThrow(
        'which accountDeletion.graceDays above 0 needs: return null for a row with no schedule.'
      )
      expect(repo['scheduleDeletion']).not.toHaveBeenCalled()
    })
  })

  describe('readStatus', () => {
    // Scenario: a scheduled account. Expected: the status says so and carries the stored date.
    it('reports a scheduled deletion with its date', async () => {
      const due = new Date('2030-01-08T00:00:00.000Z')
      const { service } = build(user({ deletionScheduledAt: due }))

      await expect(service.readStatus(CALLER)).resolves.toMatchObject({
        status: 'scheduled',
        deleteAfter: due.toISOString(),
        graceDays: 7
      })
    })

    // Scenario: a plain account on a host with no workspace layer. Expected: none, no date.
    it('reports none for an account with nothing scheduled', async () => {
      const { service } = build(user(), { bare: true })

      await expect(service.readStatus(CALLER)).resolves.toMatchObject({
        status: 'none',
        deleteAfter: null
      })
    })
  })

  describe('cancel', () => {
    // Scenario: a scheduled account is cancelled. Expected: revoke, then clear, then the cache.
    it('revokes, clears, then drops the cached status', async () => {
      const { service, calls, hooks } = build(
        user({ deletionScheduledAt: new Date(Date.now() + DAY), status: 'banned' })
      )

      await expect(service.cancel(REF, CONTEXT)).resolves.toBe('cancelled')

      expect(calls).toEqual(['revoke:all_sessions_revoked', 'clear', 'drop-cache'])
      expect(hooks['onAccountDeletionCancelled']).toHaveBeenCalledTimes(1)
    })

    // Scenario: the event append never settles on a cancel. Expected: the date is cleared, the
    // cache is dropped and the host is told before the request waits on the append alone.
    it('has cleared the date and dropped the cache before an append that never settles', async () => {
      const { service, calls, hooks, events } = build(
        user({ deletionScheduledAt: new Date(Date.now() + DAY) })
      )
      events.settle.mockImplementation(() => new Promise<never>(() => undefined))
      let answered = false

      void service.cancel(REF, CONTEXT).then(() => {
        answered = true
      })
      await jest.advanceTimersByTimeAsync(0)

      expect(events.settle).toHaveBeenCalledTimes(1)
      expect(calls).toEqual(['revoke:all_sessions_revoked', 'clear', 'drop-cache'])
      expect(hooks['onAccountDeletionCancelled']).toHaveBeenCalledTimes(1)
      expect(answered).toBe(false)
    })

    // Scenario: a job cancels with no request context and the host has no hooks. Expected: it
    // still cancels, with a minimal context for the event.
    it('cancels without a context and without hooks', async () => {
      const { service, events } = build(user({ deletionScheduledAt: new Date(Date.now() + DAY) }), {
        bare: true
      })

      await expect(service.cancel(REF)).resolves.toBe('cancelled')

      expect(events.settle).toHaveBeenCalledTimes(1)
      expect(events.settle).toHaveBeenCalledWith(expect.objectContaining({ ip: '', userAgent: '' }))
    })

    it('names a missing port method', async () => {
      const { service } = build(user({ deletionScheduledAt: new Date(Date.now() + DAY) }), {
        repo: { cancelScheduledDeletion: undefined }
      })

      await expect(service.cancel(REF, CONTEXT)).rejects.toThrow(/cancelScheduledDeletion/)
    })

    // Scenario: the date has passed and the job has not claimed the account. Expected: the cancel
    // succeeds and clears the date.
    it('cancels once the date has passed and the deletion has not begun', async () => {
      const { service, repo, calls } = build(
        user({ deletionScheduledAt: new Date(Date.now() - DAY), deletionStartedAt: null })
      )

      await expect(service.cancel(REF, CONTEXT)).resolves.toBe('cancelled')

      expect(repo['cancelScheduledDeletion']).toHaveBeenCalledTimes(1)
      expect(calls).toContain('clear')
    })

    // Scenario: nothing is scheduled. Expected: not_scheduled and nothing written.
    it('leaves an unscheduled account alone', async () => {
      const { service, repo, calls } = build(user())

      await expect(service.cancel(REF, CONTEXT)).resolves.toBe('not_scheduled')

      expect(repo['cancelScheduledDeletion']).not.toHaveBeenCalled()
      expect(calls).toEqual([])
    })

    // Scenario: the row is gone at the first read, or the port finds it gone at the write.
    // Expected: auth.token_invalid both times, never not_scheduled, and nothing announced.
    it('refuses an account that no longer exists', async () => {
      const { service } = build(null)

      await expect(service.cancel(REF, CONTEXT)).rejects.toMatchObject({
        response: { error: { code: AUTH_ERROR_CODES.TOKEN_INVALID } }
      })
    })

    it('refuses an account the store finds gone at the write', async () => {
      const { service, hooks } = build(user({ deletionScheduledAt: new Date(Date.now() + DAY) }), {
        repo: { cancelScheduledDeletion: jest.fn(async () => 'not_found') }
      })

      await expect(service.cancel(REF, CONTEXT)).rejects.toMatchObject({
        response: { error: { code: AUTH_ERROR_CODES.TOKEN_INVALID } }
      })
      expect(hooks['onAccountDeletionCancelled']).not.toHaveBeenCalled()
    })

    // Scenario: the store says nothing was scheduled by the time of the write. Expected:
    // not_scheduled and no announcement.
    it('answers not_scheduled when the store finds nothing to clear', async () => {
      const { service, hooks } = build(user({ deletionScheduledAt: new Date(Date.now() + DAY) }), {
        repo: { cancelScheduledDeletion: jest.fn(async () => 'not_scheduled') }
      })

      await expect(service.cancel(REF, CONTEXT)).resolves.toBe('not_scheduled')

      expect(hooks['onAccountDeletionCancelled']).not.toHaveBeenCalled()
    })

    // Scenario: the job claimed the account. Expected: 409, before and after the store's own say.
    it('refuses a claimed deletion', async () => {
      const claimed = user({
        deletionScheduledAt: new Date(Date.now() - DAY),
        deletionStartedAt: new Date()
      })
      const { service, repo, calls } = build(claimed)
      expect(codeOf(await refusal(service.cancel(REF, CONTEXT)))).toBe(
        AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT
      )
      expect(repo['cancelScheduledDeletion']).not.toHaveBeenCalled()
      expect(calls).toEqual([])

      const race = build(user({ deletionScheduledAt: new Date(Date.now() + DAY) }), {
        repo: { cancelScheduledDeletion: jest.fn(async () => 'in_progress') }
      })
      expect(codeOf(await refusal(race.service.cancel(REF, CONTEXT)))).toBe(
        AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT
      )
    })
  })

  describe('finalizeDue', () => {
    const due = (over: Record<string, unknown> = {}): Record<string, unknown> =>
      user({ deletionScheduledAt: new Date(Date.now() - DAY), ...over })

    // Scenario: a due account. Expected: claimed, then removed through the shared tail.
    it('claims, then deletes', async () => {
      const { service, calls, hooks } = build(due())

      await expect(service.finalizeDue(REF)).resolves.toBe('deleted')

      expect(calls).toEqual([
        'claim',
        'revoke:account_deleted',
        'drop-cache',
        'delete',
        'revoke:account_deleted',
        'drop-cache'
      ])
      expect(hooks['afterAccountDeletion']).toHaveBeenCalledTimes(1)
    })

    // Scenario: a banned account that is due. Expected: deleted; the ban holds nothing back.
    it('finalizes a banned account', async () => {
      const { service } = build(due({ status: 'banned' }))

      await expect(service.finalizeDue(REF)).resolves.toBe('deleted')
    })

    it.each([
      ['no row', null, 'not_found'],
      ['no date', user(), 'not_scheduled']
    ])('answers for %s', async (_name, row, result) => {
      const { service } = build(row)

      await expect(service.finalizeDue(REF)).resolves.toBe(result)
    })

    // Scenario: the date is this very instant. Expected: the account is due, not deferred.
    it('treats a date that is exactly now as due', async () => {
      const { service } = build(due({ deletionScheduledAt: new Date(Date.now()) }))

      await expect(service.finalizeDue(REF)).resolves.toBe('deleted')
    })

    // Scenario: the date is in the future. Expected: not_due and no claim.
    it('does not claim before the date', async () => {
      const { service, repo } = build(user({ deletionScheduledAt: new Date(Date.now() + DAY) }))

      await expect(service.finalizeDue(REF)).resolves.toBe('not_due')

      expect(repo['beginDeletion']).not.toHaveBeenCalled()
    })

    // Scenario: a cancel got there first. Expected: not_scheduled and nothing removed.
    it('removes nothing when a cancel won the claim', async () => {
      const { service, repo } = build(due(), {
        repo: { beginDeletion: jest.fn(async () => 'not_scheduled') }
      })

      await expect(service.finalizeDue(REF)).resolves.toBe('not_scheduled')

      expect(repo['delete']).not.toHaveBeenCalled()
    })

    // Scenario: the sole-owner scan is incomplete. Expected: blocked, as a listed workspace is.
    it('answers blocked when the scan did not reach the last page', async () => {
      const { service } = build(due(), { scan: { rows: [], complete: false } })

      await expect(service.finalizeDue(REF)).resolves.toBe('blocked')
    })

    // Scenario: a host with no workspace layer. Expected: nothing can block; the account is deleted.
    it('finalizes with no workspace layer', async () => {
      const { service } = build(due(), { bare: true })

      await expect(service.finalizeDue(REF)).resolves.toBe('deleted')
    })

    // Scenario: the account became a sole owner. Expected: blocked before the claim, so a cancel
    // still works.
    it('answers blocked before the claim', async () => {
      const { service, repo } = build(due(), {
        scan: { rows: [{ id: 'ws-1', name: 'A', status: 'active' }], complete: true }
      })

      await expect(service.finalizeDue(REF)).resolves.toBe('blocked')

      expect(repo['beginDeletion']).not.toHaveBeenCalled()
    })

    // Scenario: the last-owner refusal comes only after the claim; then the workspace is resolved.
    // Expected: blocked, then a retry resumes the claimed account and deletes it.
    it('maps a refusal after the claim to blocked, then resumes', async () => {
      const { service, memberships, repo } = build(due())
      memberships.removeAllForUser.mockRejectedValueOnce(
        new AuthException(AUTH_ERROR_CODES.LAST_OWNER)
      )
      repo['beginDeletion']?.mockResolvedValueOnce('begun').mockResolvedValueOnce('already_begun')

      await expect(service.finalizeDue(REF)).resolves.toBe('blocked')
      await expect(service.finalizeDue(REF)).resolves.toBe('deleted')

      expect(repo['delete']).toHaveBeenCalledTimes(1)
    })

    // Scenario: the row is gone when the claim is made. Expected: not_found.
    it('answers not_found when the claim finds no row', async () => {
      const { service } = build(due(), {
        repo: { beginDeletion: jest.fn(async () => 'not_found') }
      })

      await expect(service.finalizeDue(REF)).resolves.toBe('not_found')
    })

    // Scenario: a refusal with another code after the claim. Expected: it propagates; only the
    // last-owner refusal is answered as blocked.
    it('lets a refusal with another code propagate', async () => {
      const { service, memberships } = build(due())
      memberships.removeAllForUser.mockRejectedValueOnce(
        new AuthException(AUTH_ERROR_CODES.FORBIDDEN)
      )

      const err = await refusal(service.finalizeDue(REF))

      expect(codeOf(err)).toBe(AUTH_ERROR_CODES.FORBIDDEN)
    })

    // Scenario: any other failure after the claim. Expected: it propagates, so the job retries.
    it('lets a failure after the claim propagate', async () => {
      const { service, memberships } = build(due())
      memberships.removeAllForUser.mockRejectedValueOnce(new Error('store down'))

      await expect(service.finalizeDue(REF)).rejects.toThrow('store down')
    })

    // Scenario: the repository lacks the method. Expected: an error that names it.
    it('names a missing port method', async () => {
      const { service } = build(due(), { repo: { beginDeletion: undefined } })

      await expect(service.finalizeDue(REF)).rejects.toThrow(/beginDeletion/)
    })
  })

  describe('the sessions_revoked rows of a sweep', () => {
    /** Wires every sweep to a row that logs itself as `row:<reason>`, refusing the listed reasons. */
    function sweepsStoring(calls: Calls, refused: readonly string[] = []): void {
      revokeEverySession.mockImplementation(async (_r, _h, _l, input: { reason: string }) => {
        calls.push(`revoke:${input.reason}`)
        return async () => {
          calls.push(`row:${input.reason}`)
          if (refused.includes(input.reason))
            throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
        }
      })
    }

    // Scenario: an account is scheduled. Expected: the date is written and the event settled before
    // either sweep stores its row, and each of the two sweeps stores one.
    it('stores the rows of both sweeps after the schedule is written and its event settled', async () => {
      const { service, calls } = build(user())
      sweepsStoring(calls)

      await service.deleteAccount(CALLER, 'pw', CONTEXT)

      expect(calls.slice(-2)).toEqual(['row:all_sessions_revoked', 'row:all_sessions_revoked'])
      expect(calls.indexOf('schedule')).toBeLessThan(calls.indexOf('row:all_sessions_revoked'))
    })

    // Scenario: the row of the first sweep is refused on a schedule. Expected: 503, with the date
    // written and the second sweep's row still attempted.
    it('answers 503 for a refused row with the date written and the other row attempted', async () => {
      const { service, calls } = build(user())
      let seen = 0
      revokeEverySession.mockImplementation(async (_r, _h, _l, input: { reason: string }) => {
        calls.push(`revoke:${input.reason}`)
        const mine = (seen += 1)
        return async () => {
          calls.push(`row:${mine}`)
          if (mine === 1) throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
        }
      })

      const error = await refusal(service.deleteAccount(CALLER, 'pw', CONTEXT))

      expect(codeOf(error)).toBe(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
      expect(calls).toEqual(expect.arrayContaining(['schedule', 'row:1', 'row:2']))
    })

    // Scenario: a scheduled account is cancelled. Expected: the date is cleared before the row.
    it('stores the row of a cancel after the date is cleared', async () => {
      const { service, calls } = build(user({ deletionScheduledAt: new Date(Date.now() + DAY) }))
      sweepsStoring(calls)

      await service.cancel(REF, CONTEXT)

      expect(calls.indexOf('clear')).toBeLessThan(calls.indexOf('row:all_sessions_revoked'))
    })

    // Scenario: the row of a cancel is refused. Expected: 503 after the date was cleared.
    it('answers 503 for the refused row of a cancel with the date cleared', async () => {
      const { service, calls } = build(user({ deletionScheduledAt: new Date(Date.now() + DAY) }))
      sweepsStoring(calls, ['all_sessions_revoked'])

      const error = await refusal(service.cancel(REF, CONTEXT))

      expect(codeOf(error)).toBe(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
      expect(calls).toContain('clear')
    })

    // Scenario: the write of a cancel fails after its sweep ran, and the row is refused too.
    // Expected: the write's error is the one raised, and the row was attempted.
    it('raises the failure of the write, not the row, when both fail on a cancel', async () => {
      const { service, calls } = build(user({ deletionScheduledAt: new Date(Date.now() + DAY) }), {
        repo: {
          cancelScheduledDeletion: jest.fn(async () => {
            throw new Error('store down')
          })
        }
      })
      sweepsStoring(calls, ['all_sessions_revoked'])

      await expect(service.cancel(REF, CONTEXT)).rejects.toThrow('store down')

      expect(calls).toContain('row:all_sessions_revoked')
    })
  })
})
