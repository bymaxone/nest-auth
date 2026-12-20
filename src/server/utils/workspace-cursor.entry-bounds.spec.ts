import { assertValidSub, assertValidTenantId } from '../guards/utils/assert-token-type'
import { MAX_IDENTIFIER_LENGTH } from './identifier-text'
import {
  decodeWorkspaceCursor,
  decodeWorkspaceTieCursor,
  encodeWorkspaceCursor,
  encodeWorkspaceTieCursor,
  isWorkspaceOwnerRole,
  WORKSPACE_CURSOR_MAX_LENGTH,
  WORKSPACE_CURSOR_PART_MAX_LENGTH,
  WORKSPACE_OWNER_ROLE_MAX_LENGTH,
  workspacePositionOf,
  workspaceQueryKey
} from './workspace-cursor'
import { assertWorkspaceId, WORKSPACE_ID_MAX_LENGTH } from './resolve-request-workspace'

/**
 * The family test of the cursor bounds: every part of every cursor, at the bound where it ENTERS the
 * library, derived from the constants that enforce it. A part a guard admits that a codec then
 * refuses is a page that throws, so each read is built from the longest value its entry admits.
 *
 * Entry bounds, and where each is enforced:
 * - tenant, member (`sub`): the token guards, MAX_IDENTIFIER_LENGTH UTF-16 units, no control character
 * - workspace id: the request resolver, WORKSPACE_ID_MAX_LENGTH code points
 * - owner role: `isWorkspaceOwnerRole`, WORKSPACE_OWNER_ROLE_MAX_LENGTH code points
 * - row id: no entry of its own; the codec's own WORKSPACE_CURSOR_PART_MAX_LENGTH is the bound
 */
const AT = new Date('2026-11-13T12:00:00.000Z')

/** The costliest well-formed text per character: a quote, which JSON escapes twice, and an emoji. */
const FILLERS = [
  ['quote', '"', 1],
  ['emoji', '😀', 2]
] as const

const repeated = (character: string, units: number, perCharacter: number): string =>
  character.repeat(Math.floor(units / perCharacter))

describe.each(FILLERS)('every read at its entry bounds, built of %s', (_name, character, units) => {
  const tenant = repeated(character, MAX_IDENTIFIER_LENGTH, units)
  const member = repeated(character, MAX_IDENTIFIER_LENGTH, units)
  const workspace = character.repeat(WORKSPACE_ID_MAX_LENGTH)
  const role = character.repeat(WORKSPACE_OWNER_ROLE_MAX_LENGTH)
  const row = workspacePositionOf(AT, character.repeat(WORKSPACE_CURSOR_PART_MAX_LENGTH))

  // Scenario: the longest value each entry admits is really admitted there. Expected: the guards, the
  // workspace resolver and the role rule accept it, and one more unit is refused, so the values
  // below are the worst case.
  it('builds each part at the longest value its entry admits', () => {
    expect(() => assertValidTenantId(tenant)).not.toThrow()
    expect(() => assertValidSub(member)).not.toThrow()
    expect(() => assertValidTenantId(tenant + 'a'.repeat(units))).toThrow()
    expect(assertWorkspaceId(workspace)).toBe(workspace)
    expect(() => assertWorkspaceId(workspace + character)).toThrow()
    expect(isWorkspaceOwnerRole(role)).toBe(true)
    expect(isWorkspaceOwnerRole(role + character)).toBe(false)
  })

  // Scenario: each read that pages by a keyset, with every key part at its bound. Expected: the
  // cursor is written, reads back as the position it was written for, and fits the page query.
  it.each([
    ['listAudit', ['listAudit', tenant, workspace]],
    ['listTenantAudit', ['listTenantAudit', tenant]],
    ['listForUser', ['listForUser', tenant, member]],
    ['listForWorkspace', ['listForWorkspace', tenant, workspace]],
    ['listSoleOwned', ['listSoleOwned', tenant, member, role]]
  ])('pages %s through a cursor that fits', (_read, parts) => {
    const query = workspaceQueryKey(...parts)

    const cursor = encodeWorkspaceCursor(query, row)

    expect(cursor.length).toBeLessThanOrEqual(WORKSPACE_CURSOR_MAX_LENGTH)
    expect(decodeWorkspaceCursor(cursor, query)).toBe(row)
  })

  // Scenario: the read that crosses tenants carries the tenant as its tie-break. Expected: the
  // longest tenant a guard admits is written and read back.
  it('pages listAcrossTenants through a tie-break of the longest tenant', () => {
    const query = workspaceQueryKey('listAllAudit')

    const cursor = encodeWorkspaceTieCursor(query, row, tenant)

    expect(cursor.length).toBeLessThanOrEqual(WORKSPACE_CURSOR_MAX_LENGTH)
    expect(decodeWorkspaceTieCursor(cursor, query)).toEqual({ position: row, tie: tenant })
  })
})

// Scenario: the numbers the length comments of the codec state. Expected: they are the measured
// worst cases, so a comment cannot go on claiming a margin the code no longer has.
describe('the worst cases the codec documents', () => {
  const quotes = (count: number): string => '"'.repeat(count)
  const row = workspacePositionOf(AT, quotes(WORKSPACE_CURSOR_PART_MAX_LENGTH))

  it.each([
    [
      'listSoleOwned',
      workspaceQueryKey(
        'listSoleOwned',
        quotes(MAX_IDENTIFIER_LENGTH),
        quotes(MAX_IDENTIFIER_LENGTH),
        quotes(WORKSPACE_OWNER_ROLE_MAX_LENGTH)
      ),
      3330
    ],
    [
      'listAudit',
      workspaceQueryKey(
        'listAudit',
        quotes(MAX_IDENTIFIER_LENGTH),
        quotes(WORKSPACE_ID_MAX_LENGTH)
      ),
      2464
    ]
  ])('is %s at %i characters', (_read, query, length) => {
    expect(encodeWorkspaceCursor(query, row)).toHaveLength(length)
  })

  it('is the tie-break cursor at 1094 characters', () => {
    const query = workspaceQueryKey('listAllAudit')

    expect(encodeWorkspaceTieCursor(query, row, quotes(MAX_IDENTIFIER_LENGTH))).toHaveLength(1094)
  })
})
