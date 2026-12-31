/**
 * Holds the client's audit types to the server's: the event types a trail can hold, the shape of a
 * row, a person and a page, and the longest `types` filter the route accepts.
 */

import type {
  WorkspaceAuditEntryClient,
  WorkspaceAuditPage,
  WorkspaceAuditPersonClient,
  WorkspaceAuditType
} from '@bymax-one/nest-auth/shared'

import type { WorkspaceAuditType as ServerAuditType } from '../interfaces/workspace-audit-repository.interface'
import type {
  WorkspaceAuditPersonView,
  WorkspaceAuditResponse,
  WorkspaceAuditView
} from '../utils/workspace-views'
import { WORKSPACE_AUDIT_TYPES } from './workspace-audit'

/** Every key the client's union names; a missing or an extra one is a compile error. */
const CLIENT_TYPES: Record<WorkspaceAuditType, true> = {
  'workspace.created': true,
  'workspace.renamed': true,
  'workspace.deletion_scheduled': true,
  'workspace.restored': true,
  'workspace.deleted': true,
  'workspace.suspended': true,
  'workspace.reactivated': true,
  'member.invited': true,
  'invitation.resent': true,
  'invitation.revoked': true,
  'invitation.accepted': true,
  'member.role_changed': true,
  'member.removed': true,
  'member.left': true,
  'ownership.transferred': true
}

/**
 * The server's row type spans every event the library emits, hook-only ones included, so its `type`
 * is held to the tuple above instead; every other field is compared as it is.
 */
type TrailRow = Omit<WorkspaceAuditView, 'type'> & { type: (typeof WORKSPACE_AUDIT_TYPES)[number] }

/** One page of the server's answer, its rows held to the tuple the same way. */
type TrailPage = Omit<WorkspaceAuditResponse, 'items'> & { items: TrailRow[] }

/** The event types that reach a store: every one the server names but the two hook-only ones. */
type PersistedType = Exclude<ServerAuditType, 'access.denied' | 'workspace.switched'>

/** `true` when the two types are identical, `false` for any difference, optional fields included. */
type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false

/**
 * Each side assigned to the other. Assignment alone lets a field one side adds as optional pass, so
 * the key sets are compared as well: a field that differs in name, type or optionality fails.
 */
const rowToClient = (row: TrailRow): WorkspaceAuditEntryClient => row
const rowToServer = (row: WorkspaceAuditEntryClient): TrailRow => row
const personToClient = (person: WorkspaceAuditPersonView): WorkspaceAuditPersonClient => person
const personToServer = (person: WorkspaceAuditPersonClient): WorkspaceAuditPersonView => person
const pageToClient = (page: TrailPage): WorkspaceAuditPage => page
const pageToServer = (page: WorkspaceAuditPage): TrailPage => page

/** Each is a compile error unless the answer is `true`. */
const sameRowKeys: Same<keyof TrailRow, keyof WorkspaceAuditEntryClient> = true
const samePersonKeys: Same<keyof WorkspaceAuditPersonView, keyof WorkspaceAuditPersonClient> = true
const samePageKeys: Same<keyof TrailPage, keyof WorkspaceAuditPage> = true
const sameTrailTypes: Same<PersistedType, (typeof WORKSPACE_AUDIT_TYPES)[number]> = true

describe('the client audit types against the server', () => {
  it('names exactly the event types a trail can hold', () => {
    expect(Object.keys(CLIENT_TYPES).sort()).toEqual([...WORKSPACE_AUDIT_TYPES].sort())
  })

  it('has a row and a person shape the server view satisfies both ways', () => {
    const person = { userId: 'u1', name: 'Ana' }
    const row: WorkspaceAuditEntryClient = {
      id: 'e1',
      at: '2026-12-01T00:00:00.000Z',
      type: 'member.left',
      actor: person,
      subject: null,
      email: null,
      role: null,
      fromRole: null,
      toRole: null
    }

    expect(rowToServer(rowToClient(rowToServer(row)))).toEqual(row)
    expect(personToServer(personToClient(personToServer(person)))).toEqual(person)
  })

  it('has the same fields on both sides of a row, a person and a page', () => {
    expect([sameRowKeys, samePersonKeys, samePageKeys]).toEqual([true, true, true])
    const page: WorkspaceAuditPage = { items: [], nextCursor: null }

    expect(pageToServer(pageToClient(pageToServer(page)))).toEqual(page)
  })

  it('lists every event type the server persists, and no other', () => {
    expect(sameTrailTypes).toBe(true)
  })

  it('keeps the longest filter, every type at once, inside the route’s 512 characters', () => {
    expect([...WORKSPACE_AUDIT_TYPES].join(',').length).toBeLessThanOrEqual(512)
  })
})
