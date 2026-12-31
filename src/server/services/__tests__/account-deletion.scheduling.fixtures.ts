/**
 * Fixtures of the {@link AccountDeletionService} unit specs for the scheduled path: an account row,
 * a repository double that logs the order of its writes, and the service wired over them. A spec that
 * imports this file mocks `../utils/session-revocation` itself, so the sweep each flow runs is the
 * double the spec shapes.
 *
 * @layer Test
 */

import { hooksRefOf } from '../../__tests__/hooks-ref-of'
import { AuthException } from '../../errors/auth-exception'
import type { HookContext } from '../../interfaces/auth-hooks.interface'
import { revokeEverySession as revokeEverySession_ } from '../../utils/session-revocation'
import { AccountDeletionService } from '../account-deletion.service'

const revokeEverySession = jest.mocked(revokeEverySession_)

/** The signed-in caller of the account's own requests: its subject, tenant and session id. */
export const CALLER = { sub: 'user-1', tenantId: 'tenant-1', sid: 'sid-1' }
/** The reference of the account the specs act on, in the shape the service takes. */
export const REF = { id: 'user-1', tenantId: 'tenant-1' }
/** A request context carrying an address, an agent and no headers. */
export const CONTEXT = { ip: '1.1.1.1', userAgent: 'ua', sanitizedHeaders: {} } as HookContext
/** One day in milliseconds. */
export const DAY = 24 * 60 * 60 * 1000

/** The log of calls in the order they happened, so a test can say what came before what. */
export type Calls = string[]

/** An active account row of tenant `tenant-1` with nothing scheduled, with `over` replacing fields. */
export function user(over: Record<string, unknown> = {}): Record<string, unknown> {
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
export function buildRepo(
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
export function buildHooks(): Record<string, jest.Mock> {
  return {
    beforeAccountDeletion: jest.fn(async () => ({ allowed: true })),
    afterAccountDeletion: jest.fn(),
    onAccountDeletionScheduled: jest.fn(),
    onAccountDeletionCancelled: jest.fn()
  }
}

/** The service wired over doubles for `row`, with the call log and the doubles the specs assert on; `over` adjusts the setup. */
export function build(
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
    return async (): Promise<void> => undefined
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
    hooksRefOf(over.bare ? null : hooks),
    (over.bare ? undefined : memberships) as never,
    undefined,
    undefined,
    events as never,
    undefined,
    over.emailProvider as never
  )
  return { service, calls, repo: repo as never, hooks, events, accountStatus, memberships }
}

/** The `AuthException` the promise rejects with; fails the calling test when it resolves or rejects with anything else. */
export async function refusal(promise: Promise<unknown>): Promise<AuthException> {
  const error: unknown = await promise.then(
    () => undefined,
    (err: unknown) => err
  )
  expect(error).toBeInstanceOf(AuthException)
  return error as AuthException
}

/** The `error.code` of an `AuthException`'s response body. */
export function codeOf(err: AuthException): string {
  return (err.getResponse() as { error: { code: string } }).error.code
}
