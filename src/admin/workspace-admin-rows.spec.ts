/**
 * @fileoverview The reading of a workspace row the host answered.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'

import { readWorkspaceRow } from './workspace-admin-rows'

const WORKSPACE = {
  id: 'w1',
  tenantId: 't1',
  name: 'Team',
  status: 'active',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  deletionScheduledAt: null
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

describe('readWorkspaceRow owners', () => {
  // Scenario: an owner list whose last entry is a hole, which `map` skips. Expected: auth.internal.
  it('refuses a list with a hole', () => {
    const ownerUserIds: string[] = new Array(2)
    ownerUserIds[0] = 'u1'
    const row = { workspace: WORKSPACE, memberCount: 2, ownerUserIds, ownerCount: 2 }
    expect(codeOf(() => readWorkspaceRow(row, 't1'))).toBe(AUTH_ERROR_CODES.INTERNAL)
  })

  // Scenario: a plain list. Expected: the owners are kept.
  it('keeps the owners of a plain list', () => {
    const row = { workspace: WORKSPACE, memberCount: 2, ownerUserIds: ['u1'], ownerCount: 1 }
    expect(readWorkspaceRow(row, 't1').ownerUserIds).toEqual(['u1'])
  })
})
