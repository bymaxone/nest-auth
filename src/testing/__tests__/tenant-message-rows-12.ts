/**
 * @fileoverview Part 12 of 14 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 12 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows12: readonly TenantMessageRow[] = [
  {
    name: 'state.create.refused.host-label',
    at: { call: 3, kind: 'field:version:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.create.refused.host-label',
    at: { call: 4, kind: 'null' },
    message: 'findByDomain must return the stored tenant, and it returned null'
  },
  {
    name: 'state.create.refused.host-label',
    at: { call: 4, kind: 'field:id:null' },
    message: 'findByDomain must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.create.refused.host-label',
    at: { call: 4, kind: 'field:hostLabel:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.create.refused.host-label',
    at: { call: 4, kind: 'field:domains:text' },
    message:
      'findByDomain must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.create.refused.host-label',
    at: { call: 4, kind: 'field:displayName:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.create.refused.host-label',
    at: { call: 4, kind: 'field:status:null' },
    message: 'findByDomain must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.create.refused.host-label',
    at: { call: 4, kind: 'field:createdAt:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.create.refused.host-label',
    at: { call: 4, kind: 'field:suspendedAt:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.create.refused.host-label',
    at: { call: 4, kind: 'field:metadata:text' },
    message:
      'findByDomain must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.create.refused.host-label',
    at: { call: 4, kind: 'field:version:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.create.refused.host-label',
    at: { call: 6, kind: 'field:items:text' },
    message: 'list must return a stored tenant exactly once'
  },
  {
    name: 'state.create.refused.host-label',
    at: { call: 7, kind: 'text' },
    message: 'a free id must resolve to nothing'
  },
  {
    name: 'state.create.refused.host-label',
    at: { call: 8, kind: 'text' },
    message: 'a free domain must resolve to nothing, in any case'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 0, kind: 'field:id:null' },
    message: 'findById must return the stored tenant, and it returned null'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 0, kind: 'field:hostLabel:null' },
    message: 'findById must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 0, kind: 'field:domains:text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 0, kind: 'field:domains:dup' },
    message: 'findById must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 0, kind: 'field:displayName:null' },
    message:
      'findById must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 0, kind: 'field:status:null' },
    message: 'findById must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 0, kind: 'field:createdAt:null' },
    message: 'findById must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 0, kind: 'field:suspendedAt:null' },
    message:
      'findById must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 0, kind: 'field:metadata:text' },
    message: 'findById must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 0, kind: 'field:version:null' },
    message: 'findById must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 1, kind: 'reject:id' },
    message: 'a create that takes a held domain must conflict on `domain`'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 1, kind: 'reject:text' },
    message: 'a unique collision must reject with tenantConflict(field)'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 2, kind: 'field:id:null' },
    message: 'findById must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 3, kind: 'null' },
    message: 'findByHostLabel must return the stored tenant, and it returned null'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 3, kind: 'field:id:null' },
    message: 'findByHostLabel must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 3, kind: 'field:hostLabel:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 3, kind: 'field:domains:text' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 3, kind: 'field:displayName:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 3, kind: 'field:status:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 3, kind: 'field:createdAt:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 3, kind: 'field:suspendedAt:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 3, kind: 'field:metadata:text' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 3, kind: 'field:version:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 4, kind: 'null' },
    message: 'findByDomain must return the stored tenant, and it returned null'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 4, kind: 'field:id:null' },
    message: 'findByDomain must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 4, kind: 'field:hostLabel:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 4, kind: 'field:domains:text' },
    message:
      'findByDomain must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 4, kind: 'field:displayName:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 4, kind: 'field:status:null' },
    message: 'findByDomain must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 4, kind: 'field:createdAt:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 4, kind: 'field:suspendedAt:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 4, kind: 'field:metadata:text' },
    message:
      'findByDomain must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 4, kind: 'field:version:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 6, kind: 'field:items:text' },
    message: 'list must return a stored tenant exactly once'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 7, kind: 'text' },
    message: 'a free id must resolve to nothing'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 8, kind: 'text' },
    message: 'a free label must resolve to nothing'
  },
  {
    name: 'state.create.refused.domain',
    at: { call: 9, kind: 'text' },
    message: 'a free domain must resolve to nothing, in any case'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 0, kind: 'text' },
    message: 'findById must return the stored tenant, and it returned null'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 0, kind: 'field:hostLabel:null' },
    message: 'findById must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 0, kind: 'field:domains:text' },
    message: 'findById must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 0, kind: 'field:displayName:null' },
    message:
      'findById must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 0, kind: 'field:status:null' },
    message: 'findById must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 0, kind: 'field:createdAt:null' },
    message: 'findById must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 0, kind: 'field:suspendedAt:null' },
    message:
      'findById must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 0, kind: 'field:metadata:text' },
    message: 'findById must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 0, kind: 'field:version:null' },
    message: 'findById must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 2, kind: 'null' },
    message: 'update must answer not_found'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 3, kind: 'field:id:null' },
    message: 'findById must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 4, kind: 'null' },
    message: 'findByHostLabel must return the stored tenant, and it returned null'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 4, kind: 'field:id:null' },
    message: 'findByHostLabel must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 4, kind: 'field:hostLabel:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 4, kind: 'field:domains:text' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 4, kind: 'field:displayName:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 4, kind: 'field:status:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 4, kind: 'field:createdAt:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 4, kind: 'field:suspendedAt:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 4, kind: 'field:metadata:text' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 4, kind: 'field:version:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 5, kind: 'null' },
    message: 'findByDomain must return the stored tenant, and it returned null'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 5, kind: 'field:id:null' },
    message: 'findByDomain must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 5, kind: 'field:hostLabel:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 5, kind: 'field:domains:text' },
    message:
      'findByDomain must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 5, kind: 'field:displayName:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 5, kind: 'field:status:null' },
    message: 'findByDomain must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 5, kind: 'field:createdAt:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 5, kind: 'field:suspendedAt:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 5, kind: 'field:metadata:text' },
    message:
      'findByDomain must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 5, kind: 'field:version:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 7, kind: 'field:items:text' },
    message: 'list must return a stored tenant exactly once'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 13, kind: 'text' },
    message: 'a free id must resolve to nothing'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 14, kind: 'text' },
    message: 'a free label must resolve to nothing'
  },
  {
    name: 'state.update.refused.not-found',
    at: { call: 15, kind: 'text' },
    message: 'a free domain must resolve to nothing, in any case'
  },
  {
    name: 'state.update.refused.stale',
    at: { call: 0, kind: 'text' },
    message: 'update must answer stale'
  },
  {
    name: 'state.update.refused.stale',
    at: { call: 0, kind: 'field:hostLabel:null' },
    message: 'findById must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.update.refused.stale',
    at: { call: 0, kind: 'field:domains:text' },
    message: 'findById must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.update.refused.stale',
    at: { call: 0, kind: 'field:displayName:null' },
    message:
      'findById must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.update.refused.stale',
    at: { call: 0, kind: 'field:status:null' },
    message: 'findById must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.update.refused.stale',
    at: { call: 0, kind: 'field:createdAt:null' },
    message: 'findById must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.update.refused.stale',
    at: { call: 0, kind: 'field:suspendedAt:null' },
    message:
      'findById must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.update.refused.stale',
    at: { call: 0, kind: 'field:metadata:text' },
    message: 'findById must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.update.refused.stale',
    at: { call: 0, kind: 'field:version:text' },
    message: 'findById must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.update.refused.stale',
    at: { call: 1, kind: 'field:id:null' },
    message: 'findById must return the stored tenant, and it returned null'
  },
  {
    name: 'state.update.refused.stale',
    at: { call: 3, kind: 'field:id:null' },
    message: 'findById must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.update.refused.stale',
    at: { call: 4, kind: 'null' },
    message: 'findByHostLabel must return the stored tenant, and it returned null'
  },
  {
    name: 'state.update.refused.stale',
    at: { call: 4, kind: 'field:id:null' },
    message: 'findByHostLabel must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.update.refused.stale',
    at: { call: 4, kind: 'field:hostLabel:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in hostLabel'
  }
]
