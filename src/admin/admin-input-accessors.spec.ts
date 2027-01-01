/**
 * @fileoverview A parameter an admin operation names is honoured or refused, never silently dropped:
 * an own accessor or an inherited value is refused where the reader takes only an own data value.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { AdminAuditEvent, IAccountProvisioner } from '@bymax-one/nest-auth'

import { readListFilters } from './account-admin-input'
import { AdminAuditRunner } from './admin-audit-runner'
import { AuthAdminService } from './auth-admin.service'
import { readOwnPasswordChange, readPlatformPage, readPlatformReason } from './platform-admin-input'
import { readTenantPage } from './tenant-admin-input'
import { readPageRequest, readReason } from './workspace-admin-input'

type Reader = (input: object) => unknown

const SYSTEM = { system: true, name: 'seed-job' } as const
const BASE_PASSWORD = { currentPassword: 'Passw0rd!x', newPassword: 'Passw0rd!y' }

/** The error code a synchronous call raises, or `undefined` when it returns. */
function codeOf(call: () => unknown): unknown {
  try {
    call()
  } catch (error) {
    return error instanceof AuthException
      ? (error.getResponse() as { error: { code: string } }).error.code
      : error
  }
  return undefined
}

/** An object whose `key` is an accessor; `reads.count` says how often the getter ran. */
function withGetter(
  base: object,
  key: string,
  value: unknown
): { input: object; reads: { count: number } } {
  const reads = { count: 0 }
  const input = Object.defineProperty({ ...base }, key, {
    enumerable: true,
    get() {
      reads.count += 1
      return value
    }
  })
  return { input, reads }
}

/** What a read answers for `key`: the parameter itself, or its field of the answer. */
function answered(c: Case, input: object): unknown {
  const result = c.read(input)
  return c.whole === true ? result : (result as Record<string, unknown>)[c.key]
}

/** An object that finds `key` only on its prototype. */
function inheriting(base: object, key: string, value: unknown): object {
  return Object.assign(Object.create({ [key]: value }) as object, base)
}

interface Case {
  readonly name: string
  /** Set when the reader answers the parameter itself rather than an object that holds it. */
  readonly whole?: true
  readonly read: Reader
  readonly base: object
  readonly key: string
  readonly value: unknown
}

const REFUSED: readonly Case[] = [
  { name: 'readPlatformPage query', read: readPlatformPage, base: {}, key: 'query', value: 'q' },
  {
    name: 'readPlatformPage statuses',
    read: readPlatformPage,
    base: {},
    key: 'statuses',
    value: ['active']
  },
  { name: 'readPlatformPage cursor', read: readPlatformPage, base: {}, key: 'cursor', value: 'c' },
  { name: 'readPlatformPage limit', read: readPlatformPage, base: {}, key: 'limit', value: 5 },
  {
    name: 'readTenantPage status',
    read: readTenantPage,
    base: {},
    key: 'status',
    value: 'suspended'
  },
  { name: 'readTenantPage search', read: readTenantPage, base: {}, key: 'search', value: 's' },
  { name: 'readTenantPage cursor', read: readTenantPage, base: {}, key: 'cursor', value: 'c' },
  { name: 'readTenantPage limit', read: readTenantPage, base: {}, key: 'limit', value: 5 },
  {
    name: 'readPlatformReason reason',
    whole: true,
    read: readPlatformReason,
    base: {},
    key: 'reason',
    value: 'r'
  },
  {
    name: 'readOwnPasswordChange sid',
    read: readOwnPasswordChange,
    base: BASE_PASSWORD,
    key: 'sid',
    value: 's1'
  }
]

describe('a named parameter on a read that takes only an own data value', () => {
  // Scenario: the parameter is an own getter. Expected: auth.validation, and the getter never runs.
  it.each(REFUSED)('$name refuses an own accessor without running it', (c) => {
    const { input, reads } = withGetter(c.base, c.key, c.value)
    expect(codeOf(() => c.read(input))).toBe(AUTH_ERROR_CODES.VALIDATION)
    expect(reads.count).toBe(0)
  })

  // Scenario: the parameter is found on the prototype. Expected: auth.validation, not a wider result.
  it.each(REFUSED)('$name refuses an inherited value', (c) => {
    expect(codeOf(() => c.read(inheriting(c.base, c.key, c.value)))).toBe(
      AUTH_ERROR_CODES.VALIDATION
    )
  })

  // Scenario: an own data property set to undefined. Expected: absent.
  it.each(REFUSED)('$name keeps an own undefined as absent', (c) => {
    const absent = answered(c, c.base)
    expect(answered(c, { ...c.base, [c.key]: undefined })).toEqual(absent)
    expect(absent).not.toEqual(c.value)
  })

  // Scenario: an own data property with a valid value. Expected: honoured.
  it.each(REFUSED)('$name honours an own data value', (c) => {
    expect(answered(c, { ...c.base, [c.key]: c.value })).toEqual(c.value)
  })

  // Scenario: a name the operation does not know. Expected: ignored.
  it.each(REFUSED)('$name ignores an unknown own name', (c) => {
    expect(answered(c, { ...c.base, zzUnknown: 1 })).toEqual(answered(c, c.base))
  })
})

describe('workspace page and reason reads', () => {
  const READS: readonly Case[] = [
    { name: 'readPageRequest cursor', read: readPageRequest, base: {}, key: 'cursor', value: 'c' },
    { name: 'readPageRequest limit', read: readPageRequest, base: {}, key: 'limit', value: 5 },
    {
      name: 'readReason reason',
      whole: true,
      read: readReason,
      base: {},
      key: 'reason',
      value: 'r'
    }
  ]

  // Scenario: the parameter is found on the prototype. Expected: auth.validation, not a dropped filter.
  it.each(READS)('$name refuses an inherited value', (c) => {
    expect(codeOf(() => c.read(inheriting(c.base, c.key, c.value)))).toBe(
      AUTH_ERROR_CODES.VALIDATION
    )
  })

  // Scenario: the parameter is an own getter. Expected: honoured.
  it.each(READS)('$name honours an own accessor', (c) => {
    const { input, reads } = withGetter(c.base, c.key, c.value)
    expect(answered(c, input)).toEqual(c.value)
    expect(reads.count).toBe(1)
  })

  // Scenario: an own undefined and an unknown name. Expected: absent and ignored.
  it.each(READS)('$name keeps an own undefined absent and ignores unknown names', (c) => {
    const absent = answered(c, c.base)
    expect(answered(c, { [c.key]: undefined, zzUnknown: 1 })).toEqual(absent)
    expect(absent).not.toEqual(c.value)
  })
})

describe('readListFilters reads each parameter once', () => {
  // Scenario: a getter that returns a valid cursor, then an oversized one. Expected: one read, so the
  // value that was validated is the value returned.
  it('reads cursor once', () => {
    const values = ['ok', 'x'.repeat(5000)]
    let reads = 0
    const raw = {
      get cursor(): string {
        return values[Math.min(reads++, 1)] as string
      }
    }
    const result = readListFilters(raw, {})
    expect(reads).toBe(1)
    expect(result.cursor).toBe('ok')
  })

  // Scenario: an accessor and an inherited value are accepted. Expected: honoured.
  it('honours an accessor and an inherited filter', () => {
    const { input } = withGetter({}, 'query', 'q')
    expect(readListFilters(input as never, {}).query).toBe('q')
    expect(readListFilters(inheriting({}, 'query', 'q') as never, {}).query).toBe('q')
  })
})

describe('AuthAdminService.createUser optional fields', () => {
  const REQUIRED = { email: 'new@example.com', name: 'New User' }
  const OPTIONAL: readonly [string, unknown][] = [
    ['password', 'Passw0rd!x'],
    ['role', 'ADMIN'],
    ['emailVerified', true]
  ]

  function build(): { service: AuthAdminService; provisioned: jest.Mock } {
    const provisioned = jest.fn().mockResolvedValue({ user: { id: 'u1' } })
    const provisioner = { provisionAccount: provisioned } satisfies IAccountProvisioner
    const runner = new AdminAuditRunner({ onAdminAction: (_event: AdminAuditEvent) => undefined })
    const service = new AuthAdminService(runner, provisioner, {
      roles: { hierarchy: { ADMIN: [] } }
    })
    return { service, provisioned }
  }

  async function outcome(input: object): Promise<{ code: unknown; provisioned: number }> {
    const { service, provisioned } = build()
    const error: unknown = await service.createUser(input as never, SYSTEM, 't1').then(
      () => undefined,
      (e: unknown) => e
    )
    const code =
      error instanceof AuthException
        ? (error.getResponse() as { error: { code: string } }).error.code
        : error
    return { code, provisioned: provisioned.mock.calls.length }
  }

  // Scenario: an own getter or an inherited value for an optional field. Expected: refused before any
  // account is provisioned, not created without the field.
  it.each(OPTIONAL)('refuses an accessor and an inherited %s', async (key, value) => {
    const { input, reads } = withGetter(REQUIRED, key, value)
    expect(await outcome(input)).toEqual({ code: AUTH_ERROR_CODES.VALIDATION, provisioned: 0 })
    expect(reads.count).toBe(0)
    expect(await outcome(inheriting(REQUIRED, key, value))).toEqual({
      code: AUTH_ERROR_CODES.VALIDATION,
      provisioned: 0
    })
  })

  // Scenario: an own undefined and an unknown name. Expected: the account is created without the field.
  it.each(OPTIONAL)('keeps an own undefined %s absent and ignores unknown names', async (key) => {
    expect(await outcome({ ...REQUIRED, [key]: undefined, zzUnknown: 1 })).toEqual({
      code: undefined,
      provisioned: 1
    })
  })
})
