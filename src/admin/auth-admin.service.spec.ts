/**
 * @fileoverview `AuthAdminService.createUser`: who may call, what it validates, and that it is audited.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { AdminAuditEvent, IAccountProvisioner } from '@bymax-one/nest-auth'

import { AdminAuditRunner } from './admin-audit-runner'
import { AuthAdminService } from './auth-admin.service'

const TENANT_ADMIN = { plane: 'dashboard', userId: 'a1', role: 'ADMIN', tenantId: 't1' } as const
const PLATFORM_ADMIN = { plane: 'platform', userId: 'p1', role: 'SUPER' } as const
const SYSTEM = { system: true, name: 'seed-job' } as const
const INPUT = { email: 'New@Example.com', name: 'New User' }
const HIERARCHY = { OWNER: ['ADMIN', 'MEMBER'], ADMIN: ['MEMBER'], MEMBER: [] }

/** A service over a recording hook and a provisioner that answers with a fixed account. */
function build(hookFails = false, hierarchy: Record<string, string[]> = HIERARCHY) {
  const events: AdminAuditEvent[] = []
  const provisioner = {
    provisionAccount: jest.fn().mockResolvedValue({ user: { id: 'u1' } })
  } satisfies IAccountProvisioner
  const runner = new AdminAuditRunner({
    onAdminAction: (event: AdminAuditEvent): void => {
      if (hookFails) throw new Error('down')
      events.push(event)
    }
  })
  const audited = jest.spyOn(runner, 'run')
  return {
    service: new AuthAdminService(runner, provisioner, { roles: { hierarchy } }),
    provisioner,
    events,
    audited
  }
}

/** The code of the refusal a call ends in. */
async function codeOf(call: Promise<unknown>): Promise<unknown> {
  const error: unknown = await call.catch((e: unknown) => e)
  return error instanceof AuthException
    ? (error.getResponse() as { error: { code: string } }).error.code
    : error
}

describe('AuthAdminService.createUser', () => {
  // Scenario: each kind of caller that may create a user in tenant t1. Expected: the account is created, the
  // event pair names the caller, and the details hold no address.
  it.each([
    [
      'a dashboard admin of the tenant',
      TENANT_ADMIN,
      { id: 'a1', plane: 'dashboard', tenantId: 't1' }
    ],
    ['a platform admin', PLATFORM_ADMIN, { id: 'p1', plane: 'platform' }],
    ['the system caller', SYSTEM, { id: 'seed-job' }]
  ])('creates the account for %s and audits it', async (_name, actor, audited) => {
    const { service, provisioner, events } = build()

    const result = await service.createUser(
      { ...INPUT, password: 'SecureP@ss1', role: 'MEMBER', emailVerified: true },
      actor,
      't1'
    )

    expect(result).toEqual({ user: { id: 'u1' } })
    expect(provisioner.provisionAccount).toHaveBeenCalledWith({
      email: 'New@Example.com',
      name: 'New User',
      password: 'SecureP@ss1',
      role: 'MEMBER',
      emailVerified: true,
      tenantId: 't1'
    })
    expect(events.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
    expect(events[0]).toMatchObject({
      action: 'auth.user.created',
      actor: audited,
      target: { type: 'user', tenantId: 't1' },
      details: { role: 'MEMBER', emailVerified: true, hasPassword: true }
    })
    expect(JSON.stringify(events)).not.toMatch(/example\.com|SecureP@ss1/)
  })

  // Scenario: no optional field. Expected: the details say so, and the provisioner gets only what was given.
  it('records an account with no role, no password and no verification', async () => {
    const { service, provisioner, events } = build()

    await service.createUser(INPUT, SYSTEM, 't1')

    expect(events[0]?.details).toEqual({ role: null, emailVerified: false, hasPassword: false })
    expect(provisioner.provisionAccount).toHaveBeenCalledWith({ ...INPUT, tenantId: 't1' })
  })

  // Scenario: a caller who may not act in the tenant, or is not an actor. Expected: refused before the
  // trail and before the provisioner.
  it.each([
    [
      'a dashboard admin of another tenant',
      { ...TENANT_ADMIN, tenantId: 't2' },
      AUTH_ERROR_CODES.FORBIDDEN
    ],
    ['no actor', undefined, AUTH_ERROR_CODES.VALIDATION],
    ['a malformed actor', { plane: 'dashboard' }, AUTH_ERROR_CODES.VALIDATION]
  ])('refuses %s', async (_name, actor, code) => {
    const { service, provisioner, events } = build()

    expect(await codeOf(service.createUser(INPUT, actor as never, 't1'))).toBe(code)
    expect(events).toEqual([])
    expect(provisioner.provisionAccount).not.toHaveBeenCalled()
  })

  // Scenario: an input the registration would not accept. Expected: 400, with nothing audited or created.
  it.each([
    ['no input', undefined],
    ['a null input', null],
    ['a missing address', { name: 'New User' }],
    ['an address that is not one', { ...INPUT, email: 'nope' }],
    ['an address over 255 characters', { ...INPUT, email: `${'a'.repeat(250)}@example.com` }],
    ['a one-character name', { ...INPUT, name: 'N' }],
    ['a name over 128 characters', { ...INPUT, name: 'n'.repeat(129) }],
    ['a name with a control character', { ...INPUT, name: 'New\nUser' }],
    ['an empty password', { ...INPUT, password: '' }],
    ['a password over 128 characters', { ...INPUT, password: 'p'.repeat(129) }],
    ['a non-text password', { ...INPUT, password: 12345678 }],
    ['an empty role', { ...INPUT, role: '' }],
    ['a non-boolean emailVerified', { ...INPUT, emailVerified: 'yes' }],
    ['an address with an unpaired surrogate', { ...INPUT, email: 'a\uD800@example.com' }],
    ['a name with an unpaired surrogate', { ...INPUT, name: 'New\uD800User' }],
    ['a password with an unpaired surrogate', { ...INPUT, password: 'SecureP@ss1\uDC00' }],
    ['a role with an unpaired surrogate', { ...INPUT, role: 'MEMBER\uD800' }]
  ])('refuses %s', async (_name, input) => {
    const { service, provisioner, events } = build()

    expect(await codeOf(service.createUser(input as never, SYSTEM, 't1'))).toBe(
      AUTH_ERROR_CODES.VALIDATION
    )
    expect(events).toEqual([])
    expect(provisioner.provisionAccount).not.toHaveBeenCalled()
  })

  // Scenario: a tenant, or a field of the caller, that holds an unpaired surrogate. Expected: 400 before
  // anything is audited or created, since it would hash like U+FFFD and share a key with another tenant.
  it.each([
    ['the tenant', SYSTEM, 't\uD800'],
    ['the name of the system caller', { ...SYSTEM, name: 'seed\uDC00' }, 't1'],
    ['the id of an administrator', { ...TENANT_ADMIN, userId: 'a\uD800' }, 't1'],
    ['the role of an administrator', { ...TENANT_ADMIN, role: 'ADMIN\uD800' }, 't1'],
    ['the tenant of an administrator', { ...TENANT_ADMIN, tenantId: 't\uD800' }, 't\uD800']
  ])('refuses an unpaired surrogate in %s', async (_name, actor, tenantId) => {
    const { service, provisioner, events } = build()

    expect(await codeOf(service.createUser(INPUT, actor, tenantId))).toBe(
      AUTH_ERROR_CODES.VALIDATION
    )
    expect(events).toEqual([])
    expect(provisioner.provisionAccount).not.toHaveBeenCalled()
  })

  // Scenario: a call that names no usable tenant, from each kind of caller. Expected: 400 before anything
  // is audited or created; a missing tenant must never reach the store, whoever calls.
  const NO_TENANT: [string, unknown][] = [
    ['undefined', undefined],
    ['null', null],
    ['an empty string', ''],
    ['a number', 7],
    ['a lone surrogate', 't\uD800']
  ]
  const CALLERS: [string, object][] = [
    ['the system caller', SYSTEM],
    ['a platform administrator', PLATFORM_ADMIN],
    ['a tenant administrator', TENANT_ADMIN]
  ]
  it.each(
    NO_TENANT.flatMap(([value, tenant]) =>
      CALLERS.map(([caller, actor]) => [`${value} from ${caller}`, actor, tenant] as const)
    )
  )('refuses a call tenant of %s', async (_name, actor, tenant) => {
    const { service, provisioner, events } = build()

    expect(await codeOf(service.createUser(INPUT, actor as never, tenant as never))).toBe(
      AUTH_ERROR_CODES.VALIDATION
    )
    expect(events).toEqual([])
    expect(provisioner.provisionAccount).not.toHaveBeenCalled()
  })

  // Scenario: each text field at exactly its shortest and its longest length, and an address with
  // spaces around it. Expected: accepted and handed on as sent.
  it.each([
    ['the shortest values', { ...INPUT, name: 'Ab', password: 'p', role: 'R' }],
    [
      'the longest values',
      { ...INPUT, name: 'n'.repeat(128), password: 'p'.repeat(128), role: 'r'.repeat(128) }
    ],
    ['an address with spaces around it', { ...INPUT, email: '  New@Example.com  ' }]
  ])('accepts %s', async (_name, input) => {
    // The role is named by the hierarchy, so the boundary lengths are roles it holds.
    const { service, provisioner } = build(false, { ...HIERARCHY, R: [], ['r'.repeat(128)]: [] })

    await service.createUser(input, SYSTEM, 't1')

    expect(provisioner.provisionAccount).toHaveBeenCalledWith({ ...input, tenantId: 't1' })
  })

  // Scenario: a value planted on Object.prototype. Expected: it is never read as input, and no account
  // is made without the field the caller appears to have named.
  it('refuses a field planted on Object.prototype', async () => {
    const { service, provisioner } = build()
    Object.defineProperty(Object.prototype, 'role', { value: 'ADMIN', configurable: true })
    try {
      expect(await codeOf(service.createUser(INPUT, SYSTEM, 't1'))).toBe(
        AUTH_ERROR_CODES.VALIDATION
      )
    } finally {
      delete (Object.prototype as { role?: string }).role
    }

    expect(provisioner.provisionAccount).not.toHaveBeenCalled()
  })

  // Scenario: the trail cannot record `requested`. Expected: 503, and no account is made.
  it('makes no account when the audit hook fails', async () => {
    const { service, provisioner } = build(true)

    expect(await codeOf(service.createUser(INPUT, SYSTEM, 't1'))).toBe(
      AUTH_ERROR_CODES.AUDIT_FAILED
    )
    expect(provisioner.provisionAccount).not.toHaveBeenCalled()
  })

  // Scenario: the provisioner refuses. Expected: its error reaches the caller, after a `failed` event.
  it('rethrows the provisioner refusal after a failed event', async () => {
    const { service, provisioner, events } = build()
    provisioner.provisionAccount.mockRejectedValue(
      new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
    )

    expect(await codeOf(service.createUser(INPUT, SYSTEM, 't1'))).toBe(
      AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS
    )
    expect(events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
  })
})

describe('AuthAdminService.createUser role ceiling', () => {
  // Scenario: a dashboard administrator (ADMIN) names a role. Expected: their own role and one below are
  // accepted; a role above is refused 403 and an unknown one 400, each with no event and no account.
  it.each([
    ['their own role', 'ADMIN', true, undefined],
    ['a role below theirs', 'MEMBER', true, undefined],
    ['a role one above theirs', 'OWNER', false, AUTH_ERROR_CODES.FORBIDDEN],
    ['a role the hierarchy does not name', 'GHOST', false, AUTH_ERROR_CODES.VALIDATION],
    ['a role planted on Object.prototype', 'toString', false, AUTH_ERROR_CODES.VALIDATION]
  ])('a dashboard administrator naming %s', async (_name, role, accepted, code) => {
    const { service, provisioner, events, audited } = build()

    const outcome = service.createUser({ ...INPUT, role }, TENANT_ADMIN, 't1')

    if (accepted) {
      await expect(outcome).resolves.toEqual({ user: { id: 'u1' } })
      expect(provisioner.provisionAccount).toHaveBeenCalledWith({ ...INPUT, role, tenantId: 't1' })
    } else {
      expect(await codeOf(outcome)).toBe(code)
      expect(events).toEqual([])
      expect(audited).not.toHaveBeenCalled()
      expect(provisioner.provisionAccount).not.toHaveBeenCalled()
    }
  })

  // Scenario: a dashboard actor whose own role is not in the hierarchy names a role it could hold.
  // Expected: refused 403, before the audit trail and the provisioner.
  it('refuses a dashboard administrator whose own role the hierarchy does not name', async () => {
    const { service, provisioner, events, audited } = build()

    const outcome = service.createUser(
      { ...INPUT, role: 'MEMBER' },
      { ...TENANT_ADMIN, role: 'STRANGER' },
      't1'
    )

    expect(await codeOf(outcome)).toBe(AUTH_ERROR_CODES.FORBIDDEN)
    expect(events).toEqual([])
    expect(audited).not.toHaveBeenCalled()
    expect(provisioner.provisionAccount).not.toHaveBeenCalled()
  })

  // Scenario: the platform administrator and the system caller name a role the hierarchy does not. Expected: refused
  // 400 before the audit trail and the provisioner, as for a dashboard administrator. Why: skipping the ceiling for
  // them must not skip the check that the role exists, or a host provisioner that replaces the role check would
  // persist the unknown name.
  it.each([
    ['a platform administrator', PLATFORM_ADMIN, 'GHOST'],
    ['the system caller', SYSTEM, 'GHOST'],
    ['a platform administrator', PLATFORM_ADMIN, 'toString'],
    ['the system caller', SYSTEM, 'toString']
  ])('%s naming the unknown role %s is refused', async (_name, actor, role) => {
    const { service, provisioner, events, audited } = build()

    const outcome = service.createUser({ ...INPUT, role }, actor, 't1')

    expect(await codeOf(outcome)).toBe(AUTH_ERROR_CODES.VALIDATION)
    expect(events).toEqual([])
    expect(audited).not.toHaveBeenCalled()
    expect(provisioner.provisionAccount).not.toHaveBeenCalled()
  })

  // Scenario: the platform administrator and the system caller name the top role. Expected: accepted.
  it.each([
    ['a platform administrator', PLATFORM_ADMIN],
    ['the system caller', SYSTEM]
  ])('%s keeps the full range', async (_name, actor) => {
    const { service, provisioner } = build()

    await service.createUser({ ...INPUT, role: 'OWNER' }, actor, 't1')

    expect(provisioner.provisionAccount).toHaveBeenCalledTimes(1)
    expect(provisioner.provisionAccount).toHaveBeenCalledWith({
      ...INPUT,
      role: 'OWNER',
      tenantId: 't1'
    })
  })

  // Scenario: a dashboard administrator names no role. Expected: nothing to hold, the account is created.
  it('lets a dashboard administrator name no role', async () => {
    const { service, provisioner } = build()

    await service.createUser(INPUT, TENANT_ADMIN, 't1')

    expect(provisioner.provisionAccount).toHaveBeenCalledTimes(1)
    expect(provisioner.provisionAccount).toHaveBeenCalledWith({ ...INPUT, tenantId: 't1' })
  })
})
