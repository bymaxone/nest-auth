/**
 * @fileoverview Reading what a host's directory answers: rows, counts and the page envelope.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'

import {
  isOfAnotherTenant,
  isOfAnotherTenantStrict,
  readCounts,
  readPage,
  readRow
} from './account-admin-rows'

const ROW = {
  id: 'u1',
  tenantId: 't1',
  email: 'ann@example.com',
  name: 'Ann',
  role: 'MEMBER',
  status: 'Banned',
  emailVerified: true,
  mfaEnabled: false,
  oauthProvider: null,
  lastLoginAt: new Date('2026-01-02T03:04:05.000Z'),
  createdAt: '2026-01-01T00:00:00.000Z',
  passwordHash: 'secret-hash',
  mfaSecret: 'secret-mfa',
  mfaRecoveryCodes: ['code']
}
const COUNTS = {
  total: 3,
  byStatus: { active: 2 },
  byRole: { MEMBER: 3 },
  emailUnverified: 1,
  mfaEnabled: 0
}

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

/** The fields `readRow` hands on, less the one computed from the others. */
const HANDED_ON_FIELDS = [
  'id',
  'tenantId',
  'email',
  'name',
  'role',
  'status',
  'emailVerified',
  'mfaEnabled',
  'oauthProvider',
  'lastLoginAt',
  'createdAt'
]

describe('readRow', () => {
  // Scenario: a row carrying credentials. Expected: only the listed fields come out, dates as ISO strings.
  it('keeps only the view fields and marks a blocked status regardless of case', () => {
    const row = readRow(ROW, 't1', ['BANNED'])

    expect(row).toEqual({
      id: 'u1',
      tenantId: 't1',
      email: 'ann@example.com',
      name: 'Ann',
      role: 'MEMBER',
      status: 'Banned',
      isBlocked: true,
      emailVerified: true,
      mfaEnabled: false,
      oauthProvider: null,
      lastLoginAt: '2026-01-02T03:04:05.000Z',
      createdAt: '2026-01-01T00:00:00.000Z'
    })
    expect(JSON.stringify(row)).not.toMatch(/secret|code/)
  })

  // Scenario: a platform read has no tenant to hold the row to. Expected: any tenant is accepted, and absent optional fields default.
  it('accepts any tenant when none is given and defaults optional fields', () => {
    const { name: _n, lastLoginAt: _l, ...bare } = ROW
    const row = readRow({ ...bare, oauthProvider: 'google' }, undefined, [])

    expect(row).toMatchObject({
      name: '',
      lastLoginAt: null,
      oauthProvider: 'google',
      isBlocked: false
    })
  })

  // Scenario: a row that is malformed or of another tenant. Expected: auth.internal, a fault of the repository.
  it.each([
    ['null', null],
    ['a string', 'row'],
    ['another tenant', { ...ROW, tenantId: 't2' }],
    ['no id', { ...ROW, id: '' }],
    ['a numeric email', { ...ROW, email: 5 }],
    ['a non-boolean flag', { ...ROW, emailVerified: 'yes' }],
    ['no creation date', { ...ROW, createdAt: undefined }],
    ['an invalid date', { ...ROW, lastLoginAt: 'not a date' }],
    ['an invalid Date object', { ...ROW, lastLoginAt: new Date(Number.NaN) }]
  ])('refuses %s', (_name, item) => {
    expect(codeOf(() => readRow(item, 't1', []))).toBe(AUTH_ERROR_CODES.INTERNAL)
  })

  // Scenario: a row whose getter throws. Expected: the throw becomes auth.internal with the cause kept.
  it('turns a throwing getter into auth.internal', () => {
    const hostile = Object.defineProperty({ ...ROW }, 'email', {
      get: () => {
        throw new Error('boom')
      }
    })
    expect(codeOf(() => readRow(hostile, 't1', []))).toBe(AUTH_ERROR_CODES.INTERNAL)
  })

  // Scenario: the fields the row hands on. Expected: exactly the list the next case walks. Why: a field added to the
  // row fails here until it is listed, so it never escapes the getter case; the list is a constant because `readRow`
  // run while the cases are collected would fail the whole file, not one case, under a fault in it.
  it('lists every field the row hands on', () => {
    expect(Object.keys(readRow(ROW, 't1', [])).filter((field) => field !== 'isBlocked')).toEqual([
      ...HANDED_ON_FIELDS
    ])
  })

  // Scenario: a getter that throws on each field the row hands on. Expected: auth.internal for every one.
  it.each(HANDED_ON_FIELDS)('turns a throwing %s getter into auth.internal', (field) => {
    const hostile = Object.defineProperty({ ...ROW }, field, {
      get: () => {
        throw new Error('boom')
      }
    })
    expect(codeOf(() => readRow(hostile, 't1', []))).toBe(AUTH_ERROR_CODES.INTERNAL)
  })

  // Scenario: a row whose getter throws. Expected: the original error is kept as the cause.
  it('keeps the cause of a throwing getter', () => {
    const boom = new Error('boom')
    const hostile = Object.defineProperty({ ...ROW }, 'email', {
      get: () => {
        throw boom
      }
    })
    let caught: unknown
    try {
      readRow(hostile, 't1', [])
    } catch (error) {
      caught = error
    }
    expect((caught as Error).cause).toBe(boom)
  })

  // Scenario: an empty or null provider, null dates, and a status unlike the blocked ones. Expected: null and not blocked.
  it('maps an empty provider and null dates to null, and an unlisted status to not blocked', () => {
    const row = readRow({ ...ROW, oauthProvider: '', lastLoginAt: null, status: 'Active' }, 't1', [
      'BANNED'
    ])

    expect(row).toMatchObject({ oauthProvider: null, lastLoginAt: null, isBlocked: false })
    expect(readRow({ ...ROW, oauthProvider: null }, 't1', ['banned']).isBlocked).toBe(true)
  })
})

describe('readCounts', () => {
  // Scenario: an answer whose getter throws. Expected: auth.internal.
  it('turns a throwing getter into auth.internal', () => {
    const hostile = Object.defineProperty({}, 'total', {
      get: () => {
        throw new Error('boom')
      }
    })
    expect(codeOf(() => readCounts(hostile))).toBe(AUTH_ERROR_CODES.INTERNAL)
  })

  // Scenario: a well-formed answer. Expected: the same numbers, copied.
  it('reads the counts', () => {
    expect(readCounts({ ...COUNTS, extra: 1 })).toEqual(COUNTS)
  })

  it.each([
    ['null', null],
    ['a string', 'counts'],
    ['a negative total', { ...COUNTS, total: -1 }],
    ['a fractional count', { ...COUNTS, mfaEnabled: 0.5 }],
    ['a non-object tally', { ...COUNTS, byRole: 3 }],
    ['a non-numeric tally entry', { ...COUNTS, byStatus: { active: '2' } }]
  ])('refuses %s', (_name, answer) => {
    expect(codeOf(() => readCounts(answer))).toBe(AUTH_ERROR_CODES.INTERNAL)
  })
})

describe('readPage', () => {
  // Scenario: an envelope whose getter throws. Expected: auth.internal.
  it('turns a throwing getter into auth.internal', () => {
    const hostile = Object.defineProperty({}, 'items', {
      get: () => {
        throw new Error('boom')
      }
    })
    expect(codeOf(() => readPage(hostile, 2))).toBe(AUTH_ERROR_CODES.INTERNAL)
  })

  // Scenario: a page within its limit, with and without a cursor. Expected: copied, a missing cursor is null.
  it('reads the envelope', () => {
    expect(readPage({ items: [1, 2], nextCursor: 'c' }, 2)).toEqual({
      items: [1, 2],
      nextCursor: 'c'
    })
    expect(readPage({ items: [] }, 2)).toEqual({ items: [], nextCursor: null })
  })

  it.each([
    ['null', null],
    ['a string', 'page'],
    ['no items', { nextCursor: null }],
    ['more items than the limit', { items: [1, 2, 3], nextCursor: null }],
    ['a numeric cursor', { items: [], nextCursor: 5 }]
  ])('refuses %s', (_name, answer) => {
    expect(codeOf(() => readPage(answer, 2))).toBe(AUTH_ERROR_CODES.INTERNAL)
  })
})

describe('isOfAnotherTenant', () => {
  // Scenario: a row naming the same tenant, another tenant, no tenant, and a non-string tenant. Expected: only a
  // string other than the one asked for is another tenant's.
  it.each([
    ['the same tenant', { tenantId: 't1' }, false],
    ['another tenant', { tenantId: 't2' }, true],
    ['no tenant', {}, false],
    ['a tenant that is not a string', { tenantId: 7 }, false]
  ])('answers %s', (_name, item, expected) => {
    expect(isOfAnotherTenant(item, 't1')).toBe(expected)
  })

  // Scenario: a row whose tenantId getter throws. Expected: auth.internal with the cause kept, never the raw error.
  it('turns a throwing getter into auth.internal with its cause', () => {
    const boom = new Error('boom')
    const hostile = Object.defineProperty({}, 'tenantId', {
      get: () => {
        throw boom
      }
    })
    const thrown = (() => {
      try {
        isOfAnotherTenant(hostile, 't1')
      } catch (error) {
        return error
      }
      return undefined
    })()

    expect(thrown).toBeInstanceOf(AuthException)
    expect((thrown as AuthException).cause).toBe(boom)
    expect(codeOf(() => isOfAnotherTenant(hostile, 't1'))).toBe(AUTH_ERROR_CODES.INTERNAL)
  })
})

describe('isOfAnotherTenantStrict', () => {
  // Scenario: a row naming the same tenant and another tenant. Expected: only the other one is another tenant's.
  it.each([
    ['the same tenant', { tenantId: 't1' }, false],
    ['another tenant', { tenantId: 't2' }, true]
  ])('answers %s', (_name, item, expected) => {
    expect(isOfAnotherTenantStrict(item, 't1')).toBe(expected)
  })

  // Scenario: a row that names no tenant, a tenant that is not a string, and no row at all. Expected: auth.internal.
  it.each([
    ['no tenant', {}],
    ['a tenant that is not a string', { tenantId: 7 }],
    ['no row', undefined]
  ])('refuses a row with %s as auth.internal', (_name, item) => {
    expect(codeOf(() => isOfAnotherTenantStrict(item, 't1'))).toBe(AUTH_ERROR_CODES.INTERNAL)
  })

  // Scenario: a row whose tenantId getter throws. Expected: auth.internal with the cause kept.
  it('turns a throwing getter into auth.internal with its cause', () => {
    const boom = new Error('boom')
    const hostile = Object.defineProperty({}, 'tenantId', {
      get: () => {
        throw boom
      }
    })
    let thrown: unknown
    try {
      isOfAnotherTenantStrict(hostile, 't1')
    } catch (error) {
      thrown = error
    }

    expect((thrown as AuthException).cause).toBe(boom)
    expect(codeOf(() => isOfAnotherTenantStrict(hostile, 't1'))).toBe(AUTH_ERROR_CODES.INTERNAL)
  })
})
