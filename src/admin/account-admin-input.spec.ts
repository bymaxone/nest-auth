/**
 * @fileoverview Validation of what a directory read takes.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'

import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  MAX_TENANT_IDS,
  readListFilters,
  readTenantIds,
  text
} from './account-admin-input'

const HIERARCHY = { OWNER: ['MEMBER'], MEMBER: [] }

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

describe('readListFilters', () => {
  // Scenario: no filter. Expected: only the default page size.
  it('defaults to one page of 25', () => {
    expect(readListFilters({}, HIERARCHY)).toEqual({ limit: DEFAULT_PAGE_SIZE })
  })

  // Scenario: every filter given and valid. Expected: each reaches the port as written.
  it('passes every valid filter on', () => {
    const raw = {
      query: 'ann',
      statuses: ['active'],
      roles: ['MEMBER'],
      emailVerified: false,
      mfaEnabled: true,
      cursor: 'c1',
      limit: MAX_PAGE_SIZE
    }
    expect(readListFilters(raw, HIERARCHY)).toEqual(raw)
  })

  // Scenario: a value outside its bound or of the wrong type. Expected: refused as validation, never clamped.
  it.each([
    ['a null input', null],
    ['a number input', 5],
    ['a limit above the maximum', { limit: MAX_PAGE_SIZE + 1 }],
    ['a limit of zero', { limit: 0 }],
    ['a fractional limit', { limit: 1.5 }],
    ['a string limit', { limit: '10' }],
    ['an empty query', { query: '' }],
    ['a query with a control character', { query: 'a\nb' }],
    ['an over-long query', { query: 'x'.repeat(129) }],
    ['an empty status list', { statuses: [] }],
    ['eleven statuses', { statuses: Array.from({ length: 11 }, (_, i) => `s${i}`) }],
    ['a role outside the hierarchy', { roles: ['ROOT'] }],
    ['an inherited role name', { roles: ['constructor'] }],
    ['a non-boolean flag', { mfaEnabled: 'yes' }],
    ['an over-long cursor', { cursor: 'x'.repeat(4097) }],
    ['a non-string cursor', { cursor: 5 }]
  ])('refuses %s', (_name, raw) => {
    expect(codeOf(() => readListFilters(raw as never, HIERARCHY))).toBe(AUTH_ERROR_CODES.VALIDATION)
  })
})

describe('readListFilters bounds', () => {
  // Scenario: values exactly at their bounds. Expected: accepted, since only a value past the bound is refused.
  it('accepts a limit of one, ten statuses and a cursor of the maximum length', () => {
    const statuses = Array.from({ length: 10 }, (_, i) => `s${i}`)
    const cursor = 'x'.repeat(4096)

    expect(readListFilters({ limit: 1, statuses, cursor }, HIERARCHY)).toEqual({
      limit: 1,
      statuses,
      cursor
    })
  })
})

describe('readTenantIds', () => {
  // Scenario: absent, valid, and out-of-bound lists. Expected: absent is unnarrowed, the rest are bounded.
  it('reads a list of tenants', () => {
    expect(readTenantIds(undefined)).toBeUndefined()
    expect(readTenantIds(['t1', 't2'])).toEqual(['t1', 't2'])
    const full = Array.from({ length: MAX_TENANT_IDS }, (_, i) => `t${i}`)
    expect(readTenantIds(full)).toEqual(full)
  })

  it.each([
    ['an empty list', []],
    ['too many tenants', Array.from({ length: MAX_TENANT_IDS + 1 }, (_, i) => `t${i}`)],
    ['a non-list', 't1'],
    ['a malformed id', ['']]
  ])('refuses %s', (_name, value) => {
    expect(codeOf(() => readTenantIds(value))).toBe(AUTH_ERROR_CODES.VALIDATION)
  })
})

describe('text', () => {
  // Scenario: values that are not a bounded printable string. Expected: refused.
  it.each([[undefined], [1], [''], ['a\u0000b'], ['x'.repeat(129)]])('refuses %p', (value) => {
    expect(codeOf(() => text(value))).toBe(AUTH_ERROR_CODES.VALIDATION)
  })

  it('accepts a bounded printable string', () => {
    expect(text('tenant-1')).toBe('tenant-1')
  })
})

/** A list whose entry is missing, not undefined: `map` skips such an entry, so the check never sees it. */
function withHole(...entries: string[]): string[] {
  const list: string[] = new Array(entries.length + 1)
  entries.forEach((entry, index) => {
    list[index] = entry
  })
  return list
}

describe('a list with a hole', () => {
  // Scenario: a list whose last entry is a hole. Expected: it is refused like any malformed entry.
  it.each([
    ['statuses', () => readListFilters({ statuses: withHole('active') }, HIERARCHY)],
    ['roles', () => readListFilters({ roles: withHole('OWNER') }, HIERARCHY)],
    ['tenantIds', () => readTenantIds(withHole('t1'))]
  ])('refuses %s', (_name, read) => {
    expect(codeOf(read)).toBe(AUTH_ERROR_CODES.VALIDATION)
  })
})
