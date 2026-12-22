/**
 * Holds the client's audit types to the server's: the event types a trail can hold, the shape of a
 * row, and the longest `types` filter the route accepts.
 */

import type {
  WorkspaceAuditEntryClient,
  WorkspaceAuditPersonClient,
  WorkspaceAuditType
} from '@bymax-one/nest-auth/shared'

import type { WorkspaceAuditView, WorkspaceAuditPersonView } from '../utils/workspace-views'
import { WORKSPACE_AUDIT_TYPES } from './workspace-audit'

/** Every key the client's union names; a missing or an extra one is a compile error. */
const CLIENT_TYPES: Record<WorkspaceAuditType, true> = {
  'workspace.created': true,
  'workspace.renamed': true,
  'workspace.deletion_scheduled': true,
  'workspace.restored': true,
  'workspace.deleted': true,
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

/** Each side assigned to the other: a field that differs in name, type or optionality fails. */
const rowToClient = (row: TrailRow): WorkspaceAuditEntryClient => row
const rowToServer = (row: WorkspaceAuditEntryClient): TrailRow => row
const personToClient = (person: WorkspaceAuditPersonView): WorkspaceAuditPersonClient => person
const personToServer = (person: WorkspaceAuditPersonClient): WorkspaceAuditPersonView => person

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

  it('keeps the longest filter, every type at once, inside the route’s 512 characters', () => {
    expect([...WORKSPACE_AUDIT_TYPES].join(',').length).toBeLessThanOrEqual(512)
  })
})
