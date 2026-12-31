/**
 * Unit tests for the order of a scheduled account deletion that resolves workspaces: the date is
 * claimed first, the entries follow it, and a refusal leaves no workspace changed.
 *
 * @layer Service
 */

import { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { HookContext } from '../interfaces/auth-hooks.interface'
import { logStore as logStore_ } from '../observability/log-event'
import { revokeEverySession as revokeEverySession_ } from '../utils/session-revocation'
import { AccountDeletionService } from './account-deletion.service'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

jest.mock('../utils/session-revocation', () => ({ revokeEverySession: jest.fn() }))
jest.mock('../observability/log-event', () => {
  const actual = jest.requireActual<typeof import('../observability/log-event')>(
    '../observability/log-event'
  )
  return { ...actual, logStore: jest.fn(actual.logStore) }
})

const revokeEverySession = jest.mocked(revokeEverySession_)
const logStore = jest.mocked(logStore_)

const CALLER = { sub: 'user-1', tenantId: 'tenant-1', sid: 'sid-1' }
const CONTEXT = { ip: '1.1.1.1', userAgent: 'ua', sanitizedHeaders: {} } as HookContext
const W1 = { id: 'w1', name: 'Acme', status: 'active' }
const W2 = { id: 'w2', name: 'Beta', status: 'active' }
const DELETE_W1 = [{ workspaceId: 'w1', action: 'delete' as const }]
const TRANSFER_W1 = [{ workspaceId: 'w1', action: 'transfer' as const, toUserId: 'user-2' }]

const ROW = {
  id: 'user-1',
  tenantId: 'tenant-1',
  email: 'a@b.co',
  status: 'active',
  passwordHash: 'h',
  deletionScheduledAt: null,
  deletionStartedAt: null
}

interface Rig {
  service: AccountDeletionService
  calls: string[]
  repo: { scheduleDeletion: jest.Mock; cancelScheduledDeletion: jest.Mock; findById: jest.Mock }
  hooks: { beforeAccountDeletion: jest.Mock; onAccountDeletionScheduled: jest.Mock }
  events: { settle: jest.Mock }
  memberships: { soleOwnedBlocking: jest.Mock; transferOwnership: jest.Mock }
  workspaces: { scheduleDeletion: jest.Mock }
  mail: jest.Mock
  logger: jest.SpyInstance
}

/** A scheduled-deletion service whose every write records its name, in order, in `calls`. */
/** The user repository: the first read finds the account unscheduled, later reads find the date. */
function userRepository(calls: string[], outcome: string): Rig['repo'] {
  const repo = {
    findById: jest.fn(async () => ({ ...ROW, deletionScheduledAt: new Date('2031-01-01') })),
    scheduleDeletion: jest.fn(async () => {
      calls.push('schedule')
      return outcome
    }),
    cancelScheduledDeletion: jest.fn(async () => {
      calls.push('withdraw')
      return 'cancelled'
    })
  }
  repo.findById.mockResolvedValueOnce(ROW as never)
  return repo as never
}

/** The workspace collaborators, each recording its write in `calls`. */
function workspaceDoubles(calls: string[]): Pick<Rig, 'memberships' | 'workspaces'> {
  return {
    memberships: {
      soleOwnedBlocking: jest.fn(async () => ({ rows: [W1], complete: true })),
      assertMayTransfer: jest.fn(),
      assertTransferTarget: jest.fn(async () => undefined),
      transferOwnership: jest.fn(async () => void calls.push('transfer')),
      removeAllForUser: jest.fn(async () => undefined)
    } as never,
    workspaces: {
      scheduleDeletion: jest.fn(async () => void calls.push('workspace-delete'))
    } as never
  }
}

function build(outcome = 'scheduled'): Rig {
  const calls: string[] = []
  revokeEverySession.mockReset()
  revokeEverySession.mockImplementation(async (_r, _h, _l, input: { reason: string }) => {
    calls.push(`revoke:${input.reason}`)
    return async () => undefined
  })
  const repo = userRepository(calls, outcome)
  const hooks = {
    beforeAccountDeletion: jest.fn(async () => {
      calls.push('host-hook')
      return { allowed: true }
    }),
    onAccountDeletionScheduled: jest.fn(() => void calls.push('scheduled-hook'))
  }
  const events = { settle: jest.fn(async () => void calls.push('event')) }
  const { memberships, workspaces } = workspaceDoubles(calls)
  const mail = jest.fn(async () => void calls.push('mail'))
  const service = new AccountDeletionService(
    {
      hmacKey: 'k',
      accountDeletion: { graceDays: 7 },
      workspaces: {
        roles: {
          ownerRole: 'owner',
          hierarchy: { owner: ['admin'], admin: ['member'], member: [] }
        },
        permissions: { deleteWorkspace: ['owner'] }
      }
    } as never,
    repo as never,
    {} as never,
    { assertReauthenticated: jest.fn(async () => void calls.push('reauth')) } as never,
    { invalidate: jest.fn(async () => void calls.push('drop-cache')) } as never,
    { invalidate: jest.fn(async () => undefined) } as never,
    hooksRefOf(hooks),
    memberships as never,
    undefined,
    workspaces as never,
    events as never,
    undefined,
    { sendAccountDeletionScheduledNotification: mail } as never
  )
  const logger = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
  return { service, calls, repo, hooks, events, memberships, workspaces, mail, logger }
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

/** Lets a detached mail or hook run before the order is read. */
const settle = async (): Promise<void> => {
  await new Promise((resolve) => setImmediate(resolve))
}

describe('AccountDeletionService, workspace entries around the schedule write', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
  })

  // Scenario: the port refuses the schedule after the body named a workspace. Expected: the refusal
  // is the answer and no workspace was changed. Why: the entries are a one-way hand-over, so they
  // cannot run before the write that can still refuse.
  it.each([
    ['status_changed', AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT],
    ['not_found', AUTH_ERROR_CODES.TOKEN_INVALID]
  ])('answers %s with no workspace written, for a delete and a transfer', async (outcome, code) => {
    for (const entries of [DELETE_W1, TRANSFER_W1]) {
      const rig = build(outcome)

      const err = await refusal(rig.service.deleteAccount(CALLER, 'pw', CONTEXT, entries))

      expect(codeOf(err)).toBe(code)
      expect(rig.workspaces.scheduleDeletion).not.toHaveBeenCalled()
      expect(rig.memberships.transferOwnership).not.toHaveBeenCalled()
    }
  })

  // Scenario: the request ran twice and the account is already scheduled. Expected: the stored date
  // is answered and the entries do not run again. Why: a repeat must not repeat the writes.
  it('answers the stored date for an already scheduled account and writes no workspace', async () => {
    const rig = build('already_scheduled')

    const answer = await rig.service.deleteAccount(CALLER, 'pw', CONTEXT, DELETE_W1)

    expect(answer?.deleteAfter).toEqual(new Date('2031-01-01'))
    expect(rig.workspaces.scheduleDeletion).not.toHaveBeenCalled()
    expect(rig.memberships.transferOwnership).not.toHaveBeenCalled()
  })

  // Scenario: a successful schedule with a delete entry. Expected: the date is written first, the
  // entries follow the cache drop and the second revocation, and the mail, the hook and the event
  // come last. Why: the notice must not announce a deletion whose entries failed.
  it('claims the date, then applies the entries, then announces', async () => {
    const rig = build()

    await rig.service.deleteAccount(CALLER, 'pw', CONTEXT, DELETE_W1)
    await settle()

    expect(rig.calls).toEqual([
      'reauth',
      'host-hook',
      'revoke:all_sessions_revoked',
      'schedule',
      'drop-cache',
      'revoke:all_sessions_revoked',
      'workspace-delete',
      'mail',
      'scheduled-hook',
      'event'
    ])
  })

  // Scenario: an entry throws after the date was written. Expected: the date is withdrawn, the cache
  // dropped and the original error rethrown, with no mail, hook or event. Why: the caller was told
  // the request failed, so the account must not stay scheduled behind that answer.
  it('withdraws the date and rethrows the original error when an entry throws', async () => {
    const rig = build()
    const failure = new AuthException(AUTH_ERROR_CODES.WORKSPACE_PENDING_DELETION)
    rig.workspaces.scheduleDeletion.mockRejectedValueOnce(failure)

    await expect(rig.service.deleteAccount(CALLER, 'pw', CONTEXT, DELETE_W1)).rejects.toBe(failure)
    await settle()

    expect(rig.repo.cancelScheduledDeletion).toHaveBeenCalledWith({
      id: 'user-1',
      tenantId: 'tenant-1'
    })
    expect(rig.calls.slice(-2)).toEqual(['withdraw', 'drop-cache'])
    expect(rig.mail).not.toHaveBeenCalled()
    expect(rig.hooks.onAccountDeletionScheduled).not.toHaveBeenCalled()
    expect(rig.events.settle).not.toHaveBeenCalled()
  })

  // Scenario: the withdrawal itself fails. Expected: the original error still reaches the caller,
  // the failed withdrawal is logged under its own operation, and the cached status is still dropped.
  // Why: the entry's refusal is what the caller can act on.
  it('rethrows the original error and logs when the withdrawal fails too', async () => {
    const rig = build()
    const failure = new AuthException(AUTH_ERROR_CODES.WORKSPACE_PENDING_DELETION)
    rig.workspaces.scheduleDeletion.mockRejectedValueOnce(failure)
    rig.repo.cancelScheduledDeletion.mockRejectedValueOnce(new Error('store down'))

    await expect(rig.service.deleteAccount(CALLER, 'pw', CONTEXT, DELETE_W1)).rejects.toBe(failure)

    expect(rig.logger).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'AUTH_STORE_FAILED',
        operation: 'scheduled_deletion_withdrawal'
      })
    )
    expect(rig.calls.slice(-1)).toEqual(['drop-cache'])
    expect(rig.mail).not.toHaveBeenCalled()
  })

  // Scenario: the repository has no `cancelScheduledDeletion` and an entry fails. Expected: the
  // original error is rethrown and the withdrawal's failure names the missing port. Why: the log
  // redacts the message, so the error handed to it is what says which port is absent.
  it('names the missing port when the repository cannot withdraw', async () => {
    const rig = build()
    const failure = new AuthException(AUTH_ERROR_CODES.WORKSPACE_PENDING_DELETION)
    rig.workspaces.scheduleDeletion.mockRejectedValueOnce(failure)
    ;(rig.repo as { cancelScheduledDeletion?: unknown }).cancelScheduledDeletion = undefined

    await expect(rig.service.deleteAccount(CALLER, 'pw', CONTEXT, DELETE_W1)).rejects.toBe(failure)

    const logged = logStore.mock.calls.at(-1)?.[3]
    expect((logged as Error).message).toContain('cancelScheduledDeletion')
  })

  // Scenario: the account solely owns a workspace and the body names none. Expected: last_owner
  // before any session is revoked or any date written. Why: the read that refuses precedes the
  // first write, whatever the list holds.
  it.each([[undefined], [[]]])(
    'refuses an unnamed workspace for the list %j before revoking or writing',
    async (entries) => {
      const rig = build()

      const err = await refusal(rig.service.deleteAccount(CALLER, 'pw', CONTEXT, entries))

      expect(codeOf(err)).toBe(AUTH_ERROR_CODES.LAST_OWNER)
      expect(rig.calls).toEqual(['reauth', 'host-hook'])
      expect(rig.repo.scheduleDeletion).not.toHaveBeenCalled()
    }
  )

  // Scenario: the body names W1 and W2, the first read lists W1 only (W2 is dropped, so it is never
  // judged or applied), and W2 becomes sole-owned while the host's hook runs. Expected: last_owner
  // naming W2 before any session is revoked. Why: naming a workspace the plan does not apply does
  // not cover it; the second read is compared with the ids that will be applied.
  it('refuses a workspace named in the body that the first read did not list', async () => {
    const rig = build()
    rig.memberships.soleOwnedBlocking
      .mockResolvedValueOnce({ rows: [W1], complete: true })
      .mockResolvedValueOnce({ rows: [W1, W2], complete: true })
    const both = [...DELETE_W1, { workspaceId: 'w2', action: 'delete' as const }]

    const err = await refusal(rig.service.deleteAccount(CALLER, 'pw', CONTEXT, both))

    expect(codeOf(err)).toBe(AUTH_ERROR_CODES.LAST_OWNER)
    expect(JSON.stringify(err.getResponse())).toContain('Beta')
    expect(JSON.stringify(err.getResponse())).not.toContain('Acme')
    expect(rig.calls).toEqual(['reauth', 'host-hook'])
    expect(rig.workspaces.scheduleDeletion).not.toHaveBeenCalled()
  })

  // Scenario: a workspace is acquired while the host's hook runs. Expected: last_owner before the
  // first revocation, nothing written. Why: the first judgement predates the hook, so the read is
  // taken again after it.
  it('reads the sole-owned workspaces again after the host hook', async () => {
    const rig = build()
    rig.memberships.soleOwnedBlocking
      .mockResolvedValueOnce({ rows: [W1], complete: true })
      .mockResolvedValueOnce({ rows: [W1, W2], complete: true })

    const err = await refusal(rig.service.deleteAccount(CALLER, 'pw', CONTEXT, DELETE_W1))

    expect(codeOf(err)).toBe(AUTH_ERROR_CODES.LAST_OWNER)
    expect(rig.calls).toEqual(['reauth', 'host-hook'])
    expect(rig.workspaces.scheduleDeletion).not.toHaveBeenCalled()
  })
})
