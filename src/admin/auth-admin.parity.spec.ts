/**
 * @fileoverview `createUser` accepts exactly what the registration and login routes accept.
 *
 * An account made here that those routes would have refused can be stored and then never sign in,
 * verify its address or reset its password. The cases hold each field at its limit and one past it, and
 * compare the answer with the DTO the routes use.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException, LoginDto, RegisterDto } from '@bymax-one/nest-auth'
import type { AdminAuditEvent, IAccountProvisioner } from '@bymax-one/nest-auth'
import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'

import { AdminAuditRunner } from './admin-audit-runner'
import { AuthAdminService } from './auth-admin.service'

const TENANT_ADMIN = (tenantId: string) =>
  ({ plane: 'dashboard', userId: 'a1', role: 'ADMIN', tenantId }) as const
const PLATFORM_ADMIN = { plane: 'platform', userId: 'p1', role: 'SUPER' } as const
const SYSTEM = { system: true, name: 'seed-job' } as const
const VALID = { email: 'new@example.com', name: 'New User', password: 'SecureP@ss1x' }

/** An address of exactly `total` characters that the address check accepts. */
function addressOfLength(total: number): string {
  const domain = [63, 63, total - 64 - 1 - 63 - 63 - 2].map((n) => 'b'.repeat(n)).join('.')
  return `${'a'.repeat(64)}@${domain}`
}

/** A service over a recording hook and a provisioner that answers with a fixed account. */
function build() {
  const events: AdminAuditEvent[] = []
  const provisioner = {
    provisionAccount: jest.fn().mockResolvedValue({ user: { id: 'u1' } })
  } satisfies IAccountProvisioner
  const runner = new AdminAuditRunner({
    onAdminAction: (event: AdminAuditEvent): void => {
      events.push(event)
    }
  })
  return {
    service: new AuthAdminService(runner, provisioner, { roles: { hierarchy: {} } }),
    provisioner,
    events
  }
}

/** Whether the service lets the call through to the provisioner. */
async function accepted(
  input: object,
  actor: object,
  tenant: string
): Promise<{ accepted: boolean; audited: number }> {
  const { service, provisioner, events } = build()
  const error: unknown = await service
    .createUser(input as never, actor as never, tenant)
    .then(() => undefined)
    .catch((e: unknown) => e)
  if (error !== undefined) {
    expect(error).toBeInstanceOf(AuthException)
    expect((error as AuthException).getResponse()).toMatchObject({
      error: { code: AUTH_ERROR_CODES.VALIDATION }
    })
  }
  return {
    accepted: provisioner.provisionAccount.mock.calls.length === 1,
    audited: events.length
  }
}

/** Whether the registration DTO accepts `fields`, on the property `key`. */
async function registrationAccepts(fields: Record<string, unknown>, key: string): Promise<boolean> {
  const errors = await validate(plainToInstance(RegisterDto, { ...VALID, ...fields }))
  return !errors.some((error) => error.property === key)
}

/** Whether the login DTO accepts `tenantId`. */
async function loginAcceptsTenant(tenantId: string): Promise<boolean> {
  const errors = await validate(
    plainToInstance(LoginDto, { email: VALID.email, password: VALID.password, tenantId })
  )
  return !errors.some((error) => error.property === 'tenantId')
}

const TENANTS: [string, string][] = [
  ['one character', 't'],
  ['128 characters', 't'.repeat(128)],
  ['129 characters', 't'.repeat(129)],
  ['65 astral characters, 130 code units', '\u{1F600}'.repeat(65)],
  ['64 astral characters, 128 code units', '\u{1F600}'.repeat(64)],
  ['a line feed', 't\n1'],
  ['a C1 control character', 't\u00851'],
  ['spaces', '   ']
]

describe('createUser and the authentication routes', () => {
  // Scenario: a call tenant at, and one past, the length the login and registration routes accept, and
  // others that differ in kind. Expected: the service accepts the tenant exactly when both DTOs do.
  it.each(TENANTS)('treats a tenant of %s as the DTOs do', async (_name, tenant) => {
    const login = await loginAcceptsTenant(tenant)
    const registration = await registrationAccepts({ tenantId: tenant }, 'tenantId')

    expect(registration).toBe(login)
    expect((await accepted(VALID, SYSTEM, tenant)).accepted).toBe(login)
  })

  // Scenario: a tenant one past the limit from each kind of caller. Expected: 400, with nothing audited and
  // no account made.
  it.each([
    ['the system caller', SYSTEM, 't'.repeat(129)],
    ['a platform administrator', PLATFORM_ADMIN, 't'.repeat(129)],
    ['a tenant administrator', TENANT_ADMIN('t'.repeat(129)), 't'.repeat(129)]
  ])('refuses a tenant of 129 characters from %s', async (_name, actor, tenant) => {
    expect(await accepted(VALID, actor, tenant)).toEqual({ accepted: false, audited: 0 })
  })

  // Scenario: a tenant of exactly 128 characters from each kind of caller. Expected: accepted.
  it.each([
    ['the system caller', SYSTEM],
    ['a platform administrator', PLATFORM_ADMIN],
    ['a tenant administrator', TENANT_ADMIN('t'.repeat(128))]
  ])('accepts a tenant of 128 characters from %s', async (_name, actor) => {
    expect((await accepted(VALID, actor, 't'.repeat(128))).accepted).toBe(true)
  })

  // Scenario: the name, the password and the address at their limits and one past. Expected: the service
  // and the registration DTO answer the same.
  it.each([
    ['a name of 128 characters', { name: 'n'.repeat(128) }, 'name'],
    ['a name of 129 characters', { name: 'n'.repeat(129) }, 'name'],
    ['a name of 128 astral characters', { name: '\u{1F600}'.repeat(128) }, 'name'],
    ['a name of 129 astral characters', { name: '\u{1F600}'.repeat(129) }, 'name'],
    ['a password of 128 astral characters', { password: '\u{1F600}'.repeat(128) }, 'password'],
    ['a password of 129 astral characters', { password: '\u{1F600}'.repeat(129) }, 'password'],
    [
      'the longest address with spaces around it',
      { email: `  ${addressOfLength(254)}  ` },
      'email'
    ],
    ['an address with spaces around it', { email: `  ${VALID.email}  ` }, 'email'],
    ['a name of 2 characters', { name: 'Ab' }, 'name'],
    ['a name of 1 character', { name: 'A' }, 'name'],
    ['a password of 128 characters', { password: 'p'.repeat(128) }, 'password'],
    ['a password of 129 characters', { password: 'p'.repeat(129) }, 'password'],
    ['the longest address', { email: addressOfLength(254) }, 'email'],
    ['an address of 256 characters', { email: addressOfLength(256) }, 'email']
  ])('treats %s as the registration does', async (_name, fields, key) => {
    const registration = await registrationAccepts(fields, key)

    expect((await accepted({ ...VALID, ...fields }, SYSTEM, 't1')).accepted).toBe(registration)
  })
})
