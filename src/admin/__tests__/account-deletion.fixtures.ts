/**
 * @fileoverview Shared setup of the `AccountDeletionActions` specs: the account row, the callers, and a
 * `wire` that hands the actions' arguments to a factory, as doubles which note the order they ran in.
 * The classes are built by the spec: this directory reaches nothing of the library but its public entries.
 *
 * @layer Test
 */

import { AuthException } from '@bymax-one/nest-auth'
import type { AdminAuditEvent, IUserDirectoryRepository } from '@bymax-one/nest-auth'

/** The role hierarchy the actions are configured with: an owner outranks an admin, an admin a member. */
export const HIERARCHY = { OWNER: ['ADMIN', 'MEMBER'], ADMIN: ['MEMBER'], MEMBER: [] }
/** A dashboard admin of tenant `t1`, who outranks the account the specs act on. */
export const DASH = { plane: 'dashboard', userId: 'a1', role: 'ADMIN', tenantId: 't1' } as const
/** A dashboard owner of tenant `t1`, the holder of the protected role. */
export const OWNER = { plane: 'dashboard', userId: 'o1', role: 'OWNER', tenantId: 't1' } as const
/** A platform-plane administrator, who has no tenant. */
export const PLATFORM = { plane: 'platform', userId: 'p1', role: 'SUPER' } as const
/** A system caller, such as a scheduled job, in place of a signed-in administrator. */
export const SYSTEM = { system: true, name: 'cleanup-job' } as const
/** The reference of the account the specs act on: user `u1` of tenant `t1`. */
export const REF = { tenantId: 't1', userId: 'u1' }
/** A 32-character key for the hashed address the audit record carries. */
export const HMAC_KEY = 'k'.repeat(32)

/** An account row of tenant `t1` as the directory returns it, with `over` replacing fields. */
export function row(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'u1',
    tenantId: 't1',
    email: 'Ann@Example.com',
    name: 'Ann',
    role: 'MEMBER',
    status: 'active',
    emailVerified: true,
    mfaEnabled: false,
    oauthProvider: null,
    lastLoginAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    passwordHash: 'hash',
    mfaSecret: 'secret',
    mfaRecoveryCodes: ['code'],
    ...over
  }
}

/** The directory's answer to the holders of the protected role: one other active holder. */
export const OTHER_HOLDER = { items: [row({ id: 'o2', role: 'OWNER' })], nextCursor: null }

/** What a step that has nothing to answer resolves to. */
export const DONE = Promise.resolve()

/** What `wire` builds the doubles from; every member is optional and defaults to a full setup. */
export interface Setup {
  found?: Record<string, unknown> | null
  /** A method set to `undefined` is one the host's directory does not implement. */
  directory?:
    { [K in keyof IUserDirectoryRepository]?: IUserDirectoryRepository[K] | undefined } | null
  hooks?: Record<string, unknown> | null
  workspaces?: boolean
  mfa?: boolean
}

/** A session sweep that notes itself, and answers a step that notes the `sessions_revoked` row it stores. */
export const sweep = (calls: string[]) => (): Promise<() => Promise<void>> => {
  calls.push('revoke')
  return Promise.resolve(() => {
    calls.push('row')
    return Promise.resolve()
  })
}

/** A double of a step that pushes its name when it runs and answers `value`. */
const noting =
  (calls: string[]) =>
  <T>(name: string, value: T): (() => T) =>
  (): T => {
    calls.push(name)
    return value
  }

/** The directory `setup` asks for: one other holder, a removal that notes itself, and the setup's overrides; none for `null`. */
function directoryOf(
  setup: Setup,
  note: ReturnType<typeof noting>
): IUserDirectoryRepository | undefined {
  if (setup.directory === null) return undefined
  return {
    list: jest.fn().mockResolvedValue(OTHER_HOLDER),
    deleteGuarded: jest.fn().mockImplementation(note('delete', 'ok')),
    ...setup.directory
  } as Partial<IUserDirectoryRepository> as IUserDirectoryRepository
}

/** The arguments of the actions after the audit runner, every one a double or a value. */
export type Rest = [never, never, never, never, never, never, never, never, never, never, never]

/** Builds the actions under test from the audit hook and the rest of their arguments. */
export type Make<A> = (onAdminAction: (event: AdminAuditEvent) => void, rest: Rest) => A

/** What `wire` returns: the actions under test and every double they were wired to. */
export interface Built<A> {
  actions: A
  events: AdminAuditEvent[]
  calls: string[]
  removal: Record<'revokeSessions' | 'logDeleted' | 'withdrawInvitation', jest.Mock>
  accountStatus: { invalidate: jest.Mock }
  otp: { invalidate: jest.Mock }
  memberships: { removeAllForUser: jest.Mock }
  mfa: { discardSetup: jest.Mock }
  users: { findById: jest.Mock }
  directory: IUserDirectoryRepository | undefined
}

/** Every effect pushes its name, so a test reads the order the removal ran in. */
export function wire<A>(make: Make<A>, setup: Setup = {}): Built<A> {
  const events: AdminAuditEvent[] = []
  const calls: string[] = []
  const note = noting(calls)
  const directory = directoryOf(setup, note)
  const step = (name: string, value: unknown = Promise.resolve()): jest.Mock =>
    jest.fn().mockImplementation(note(name, value))
  const removal = {
    revokeSessions: jest.fn().mockImplementation(sweep(calls)),
    logDeleted: step('log', undefined),
    withdrawInvitation: step('invitation', Promise.resolve(false))
  }
  const accountStatus = { invalidate: step('status', DONE) }
  const otp = { invalidate: step('otp') }
  const memberships = { removeAllForUser: step('memberships', Promise.resolve([])) }
  const mfa = { discardSetup: step('mfa') }
  const users = {
    findById: jest.fn().mockResolvedValue(setup.found === undefined ? row() : setup.found)
  }
  const actions = make(
    (e: AdminAuditEvent): void => void events.push(e),
    [
      removal as never,
      accountStatus as never,
      otp.invalidate as never,
      { roles: { hierarchy: HIERARCHY }, blockedStatuses: ['BANNED'], hmacKey: HMAC_KEY } as never,
      users as never,
      'OWNER' as never,
      { active: 'active', suspended: 'suspended' } as never,
      (setup.hooks ?? {}) as never,
      (setup.workspaces === false ? undefined : memberships) as never,
      (setup.mfa === false ? undefined : mfa) as never,
      directory as never
    ]
  )
  return {
    actions,
    events,
    calls,
    removal,
    accountStatus,
    otp,
    memberships,
    mfa,
    users,
    directory
  }
}

/** The error code the promise rejects with, the rejection itself when it is not an `AuthException`, and `undefined` when it resolves. */
export async function code(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error instanceof AuthException ? codeOf(error.getResponse()) : error
  }
  return undefined
}

/** The `error.code` of a response body, or `undefined` when the body has none. */
export function codeOf(response: unknown): unknown {
  return (response as { error?: { code?: string } } | undefined)?.error?.code
}
