/**
 * @fileoverview Tests for `WorkspaceAuditQueryDto`: the shapes the audit query string may take.
 *
 * @layer Test
 */

import 'reflect-metadata'

import { plainToInstance } from 'class-transformer'
import { validateSync } from 'class-validator'

import { WorkspaceAuditQueryDto } from './workspace-audit-query.dto'

/** The validation errors a query string produces, by property. */
function errorsOf(query: Record<string, unknown>): string[] {
  return validateSync(plainToInstance(WorkspaceAuditQueryDto, query)).map((error) => error.property)
}

describe('WorkspaceAuditQueryDto', () => {
  it('accepts an empty query and a full one', () => {
    expect(errorsOf({})).toEqual([])
    expect(
      errorsOf({
        from: '2026-12-01T00:00:00Z',
        to: '2026-12-02T10:30:00.123+02:00',
        types: 'member.invited,invitation.resent',
        actorUserId: 'u1',
        subjectUserId: 'u2',
        cursor: 'abc',
        limit: '20'
      })
    ).toEqual([])
  })

  it.each(['2026-12-01', 'yesterday', '2026-12-01T00:00:00', '2026-12-01 00:00:00Z', ''])(
    'refuses %p as an instant',
    (value) => {
      expect(errorsOf({ from: value })).toEqual(['from'])
      expect(errorsOf({ to: value })).toEqual(['to'])
    }
  )

  it('refuses an instant over 40 characters', () => {
    expect(errorsOf({ from: `2026-12-01T00:00:00.${'1'.repeat(30)}Z` })).toEqual(['from'])
  })

  it.each(['Member.invited', 'member.invited,', ',member.invited', 'a b', 'member.invited;x', ''])(
    'refuses %p as a list of types',
    (value) => {
      expect(errorsOf({ types: value })).toEqual(['types'])
    }
  )

  it('refuses a type list over 512 characters', () => {
    expect(
      errorsOf({ types: Array.from({ length: 60 }, () => 'member.invited').join(',') })
    ).toEqual(['types'])
  })

  it.each(['actorUserId', 'subjectUserId'])('bounds %s', (field) => {
    expect(errorsOf({ [field]: 'x'.repeat(128) })).toEqual([])
    expect(errorsOf({ [field]: 'x'.repeat(129) })).toEqual([field])
    expect(errorsOf({ [field]: '' })).toEqual([field])
    expect(errorsOf({ [field]: 'a\u0000b' })).toEqual([field])
    expect(errorsOf({ [field]: 7 })).toEqual([field])
  })
})
