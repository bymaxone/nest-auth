/**
 * @fileoverview The reading of a page of administrators the host answered.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'

import { readAdministratorPage } from './platform-admin-rows'

const POLICY = { blockedStatuses: [], mfaRequired: false }
const ROW = {
  id: 'a1',
  email: 'a@example.com',
  name: 'Ann',
  role: 'ADMIN',
  status: 'active',
  mfaEnabled: false,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-02T00:00:00.000Z')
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

describe('readAdministratorPage items', () => {
  // Scenario: a page whose last entry is a hole, which `map` skips. Expected: auth.internal.
  it('refuses a page with a hole', () => {
    const items: unknown[] = new Array(2)
    items[0] = ROW
    expect(codeOf(() => readAdministratorPage({ items, nextCursor: null }, 5, POLICY))).toBe(
      AUTH_ERROR_CODES.INTERNAL
    )
  })

  // Scenario: a plain page. Expected: each row is projected.
  it('reads a plain page', () => {
    const page = readAdministratorPage({ items: [ROW], nextCursor: null }, 5, POLICY)
    expect(page.items.map((item) => item.id)).toEqual(['a1'])
  })
})
