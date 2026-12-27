/**
 * @fileoverview The tenant scope of every administrative call on one account: a dashboard actor of
 * another tenant is refused with `auth.forbidden` before any port is called and before any audit event.
 * The service and its four action classes are the real ones; every port they reach records its calls.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { AdminAuditEvent } from '@bymax-one/nest-auth'

import { AccountActions } from './account-actions'
import { AuthAccountAdminService } from './account-admin.service'
import { AccountDeletionActions } from './account-deletion-actions'
import { AccountSecurityActions } from './account-security-actions'
import { AccountSessionActions } from './account-session-actions'
import { AdminAuditRunner } from './admin-audit-runner'

const REF = { tenantId: 't1', userId: 'u1' }
const OTHER = { plane: 'dashboard', userId: 'x1', role: 'OWNER', tenantId: 't2' } as const
const HASH = 'a'.repeat(64)

type Call = (service: AuthAccountAdminService) => Promise<unknown>

/** Every method of the service that acts on one account, with a call that is valid in every other way. */
const SCOPED: Record<string, Call> = {
  getUser: (s) => s.getUser(REF, OTHER),
  suspendUser: (s) => s.suspendUser(REF, OTHER),
  reactivateUser: (s) => s.reactivateUser(REF, OTHER),
  changeUserRole: (s) => s.changeUserRole(REF, OTHER, { role: 'ADMIN' }),
  unlockUser: (s) => s.unlockUser(REF, OTHER),
  revokeUserSessions: (s) => s.revokeUserSessions(REF, OTHER),
  revokeUserSession: (s) => s.revokeUserSession(REF, OTHER, { sessionHash: HASH }),
  resetUserMfa: (s) => s.resetUserMfa(REF, OTHER),
  requireEmailReverification: (s) => s.requireEmailReverification(REF, OTHER, { send: true }),
  resendVerification: (s) => s.resendVerification(REF, OTHER),
  deleteUser: (s) => s.deleteUser(REF, OTHER)
}

/** The methods that are not scoped to one account: they read a tenant or the platform, or report config. */
const NOT_ONE_ACCOUNT = [
  'constructor',
  'describeConfig',
  'listUsers',
  'countUsers',
  'listUsersAcrossTenants',
  'countUsersAcrossTenants'
]

/** A port whose every method, and the port itself when it is a function, records its call and answers nothing. */
function port(name: string, calls: string[]): never {
  const record = (path: string) => (): Promise<undefined> => {
    calls.push(path)
    return Promise.resolve(undefined)
  }
  return new Proxy(record(name), {
    get: (_target, key) => (typeof key === 'string' ? record(`${name}.${key}`) : undefined)
  }) as never
}

const OPTIONS = {
  roles: { hierarchy: { OWNER: ['ADMIN', 'MEMBER'], ADMIN: ['MEMBER'], MEMBER: [] } },
  blockedStatuses: ['suspended'],
  sessions: { enabled: true }
} as never
const STATUSES = { active: 'active', suspended: 'suspended' }

/** Every port the service and its action classes reach, each recording its calls into `calls`. */
function portsOf(calls: string[]) {
  return {
    auth: port('auth', calls),
    accountStatus: port('accountStatus', calls),
    users: port('users', calls),
    directory: port('directory', calls),
    sessions: port('sessions', calls),
    mfa: port('mfa', calls),
    memberships: port('memberships', calls),
    verificationSend: port('verificationSend', calls),
    removal: port('removal', calls),
    dropCode: port('dropCode', calls)
  }
}

/** The four action classes over those ports. */
function actionsOf(runner: AdminAuditRunner, p: ReturnType<typeof portsOf>) {
  const { auth, accountStatus, users, directory, sessions, mfa, memberships } = p
  return {
    actions: new AccountActions(
      runner,
      auth,
      accountStatus,
      OPTIONS,
      users,
      STATUSES,
      'OWNER',
      directory
    ),
    sessionActions: new AccountSessionActions(runner, auth, sessions, OPTIONS, users),
    securityActions: new AccountSecurityActions(
      runner,
      auth,
      accountStatus,
      OPTIONS,
      users,
      p.verificationSend,
      mfa,
      directory
    ),
    deletionActions: new AccountDeletionActions(
      runner,
      p.removal,
      accountStatus,
      p.dropCode,
      OPTIONS,
      users,
      'OWNER',
      STATUSES,
      undefined,
      memberships,
      mfa,
      directory
    )
  }
}

function build() {
  const calls: string[] = []
  const events: AdminAuditEvent[] = []
  const runner = new AdminAuditRunner({
    onAdminAction: (event: AdminAuditEvent): void => void events.push(event)
  })
  const p = portsOf(calls)
  const a = actionsOf(runner, p)
  const service = new AuthAccountAdminService(
    runner,
    p.auth,
    p.sessions,
    OPTIONS,
    p.users,
    STATUSES,
    a.actions,
    a.sessionActions,
    a.securityActions,
    a.deletionActions,
    p.directory,
    p.memberships
  )
  return { service, calls, events }
}

async function codeOf(call: Promise<unknown>): Promise<unknown> {
  const error: unknown = await call.catch((e: unknown) => e)
  return error instanceof AuthException
    ? (error.getResponse() as { error: { code: string } }).error.code
    : error
}

describe('the tenant scope of a call on one account', () => {
  // Scenario: a dashboard actor of tenant t2 acts on an account of t1. Expected: forbidden, and nothing was read, written or audited.
  it.each(Object.entries(SCOPED))(
    '%s refuses a dashboard actor of another tenant before any port call or audit event',
    async (_name, call) => {
      const { service, calls, events } = build()

      expect(await codeOf(call(service))).toBe(AUTH_ERROR_CODES.FORBIDDEN)
      expect(calls).toEqual([])
      expect(events).toEqual([])
    }
  )

  // Scenario: a session named by id instead of hash. Expected: the same refusal, with no session listing.
  it('refuses revokeUserSession by id before listing the sessions', async () => {
    const { service, calls, events } = build()

    expect(await codeOf(service.revokeUserSession(REF, OTHER, { sessionId: 'abcdef01' }))).toBe(
      AUTH_ERROR_CODES.FORBIDDEN
    )
    expect(calls).toEqual([])
    expect(events).toEqual([])
  })

  // Scenario: a method is added to the service. Expected: it joins the table above or the list of calls that name no one account.
  it('names every method of the service in the table or in the list of calls that name no one account', () => {
    const methods = Object.getOwnPropertyNames(AuthAccountAdminService.prototype).filter(
      (name) => typeof Reflect.get(AuthAccountAdminService.prototype, name) === 'function'
    )
    const publicMethods = methods.filter((name) => !isPrivate(name))
    const known = new Set([...Object.keys(SCOPED), ...NOT_ONE_ACCOUNT])

    expect(publicMethods.filter((name) => !known.has(name))).toEqual([])
    expect(Object.keys(SCOPED).filter((name) => !publicMethods.includes(name))).toEqual([])
  })
})

/** The service's own helpers, which no caller reaches. */
const HELPERS = new Set([
  'present',
  'withLockout',
  'detail',
  'sessionViews',
  'workspaceViews',
  'activeMemberships',
  'scopeOf',
  'requireDirectory'
])

function isPrivate(name: string): boolean {
  return HELPERS.has(name)
}
