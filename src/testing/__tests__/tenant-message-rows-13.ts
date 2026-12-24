/**
 * @fileoverview Part 13 of 19 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 13 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows13: readonly TenantMessageRow[] = [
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
    at: { call: 3, kind: 'field:deletionScheduledFor:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in deletionScheduledFor'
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
    at: { call: 4, kind: 'field:deletionScheduledFor:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in deletionScheduledFor'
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
    name: 'state.update.applied.display-name',
    at: { call: 0, kind: 'text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 0, kind: 'field:hostLabel:null' },
    message:
      'the row update returns must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 0, kind: 'field:domains:text' },
    message:
      'the row update returns must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 0, kind: 'field:status:null' },
    message:
      'the row update returns must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 0, kind: 'field:createdAt:null' },
    message:
      'the row update returns must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 0, kind: 'field:suspendedAt:null' },
    message:
      'the row update returns must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 0, kind: 'field:deletionScheduledFor:null' },
    message:
      'the row update returns must return every field and the version as stored, but differs in deletionScheduledFor'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 0, kind: 'field:metadata:text' },
    message:
      'the row update returns must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 0, kind: 'field:version:null' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 1, kind: 'null' },
    message: 'the row update returns must return the stored tenant, and it returned null'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 1, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 1, kind: 'field:id:null' },
    message:
      'the row update returns must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 1, kind: 'field:displayName:null' },
    message:
      'the row update returns must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 1, kind: 'field:version:null' },
    message:
      'the row update returns must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 2, kind: 'null' },
    message: 'findById must return the stored tenant, and it returned null'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 2, kind: 'field:id:null' },
    message: 'findById must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 2, kind: 'field:hostLabel:null' },
    message: 'findById must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 2, kind: 'field:domains:text' },
    message: 'findById must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 2, kind: 'field:displayName:null' },
    message:
      'findById must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 2, kind: 'field:status:null' },
    message: 'findById must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 2, kind: 'field:createdAt:null' },
    message: 'findById must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 2, kind: 'field:suspendedAt:null' },
    message:
      'findById must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 2, kind: 'field:deletionScheduledFor:null' },
    message:
      'findById must return every field and the version as stored, but differs in deletionScheduledFor'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 2, kind: 'field:metadata:text' },
    message: 'findById must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 2, kind: 'field:version:null' },
    message: 'findById must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 3, kind: 'null' },
    message: 'findByHostLabel must return the stored tenant, and it returned null'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 3, kind: 'field:id:null' },
    message: 'findByHostLabel must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 3, kind: 'field:hostLabel:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 3, kind: 'field:domains:text' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 3, kind: 'field:displayName:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 3, kind: 'field:status:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 3, kind: 'field:createdAt:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 3, kind: 'field:suspendedAt:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 3, kind: 'field:deletionScheduledFor:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in deletionScheduledFor'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 3, kind: 'field:metadata:text' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 3, kind: 'field:version:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 4, kind: 'null' },
    message: 'findByDomain must return the stored tenant, and it returned null'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 4, kind: 'field:id:null' },
    message: 'findByDomain must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 4, kind: 'field:hostLabel:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 4, kind: 'field:domains:text' },
    message:
      'findByDomain must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 4, kind: 'field:displayName:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 4, kind: 'field:status:null' },
    message: 'findByDomain must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 4, kind: 'field:createdAt:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 4, kind: 'field:suspendedAt:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 4, kind: 'field:deletionScheduledFor:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in deletionScheduledFor'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 4, kind: 'field:metadata:text' },
    message:
      'findByDomain must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 4, kind: 'field:version:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.update.applied.display-name',
    at: { call: 6, kind: 'field:items:text' },
    message: 'list must return a stored tenant exactly once'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 0, kind: 'text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 0, kind: 'field:domains:text' },
    message:
      'the row update returns must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 0, kind: 'field:displayName:null' },
    message:
      'the row update returns must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 0, kind: 'field:status:null' },
    message:
      'the row update returns must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 0, kind: 'field:createdAt:null' },
    message:
      'the row update returns must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 0, kind: 'field:suspendedAt:null' },
    message:
      'the row update returns must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 0, kind: 'field:deletionScheduledFor:null' },
    message:
      'the row update returns must return every field and the version as stored, but differs in deletionScheduledFor'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 0, kind: 'field:metadata:text' },
    message:
      'the row update returns must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 0, kind: 'field:version:null' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 1, kind: 'null' },
    message: 'the row update returns must return the stored tenant, and it returned null'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 1, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 1, kind: 'field:id:null' },
    message:
      'the row update returns must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 1, kind: 'field:hostLabel:null' },
    message:
      'the row update returns must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 1, kind: 'field:version:null' },
    message:
      'the row update returns must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 2, kind: 'null' },
    message: 'findById must return the stored tenant, and it returned null'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 2, kind: 'field:id:null' },
    message: 'findById must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 2, kind: 'field:hostLabel:null' },
    message: 'findById must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 2, kind: 'field:domains:text' },
    message: 'findById must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 2, kind: 'field:displayName:null' },
    message:
      'findById must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 2, kind: 'field:status:null' },
    message: 'findById must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 2, kind: 'field:createdAt:null' },
    message: 'findById must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 2, kind: 'field:suspendedAt:null' },
    message:
      'findById must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 2, kind: 'field:deletionScheduledFor:null' },
    message:
      'findById must return every field and the version as stored, but differs in deletionScheduledFor'
  },
  {
    name: 'state.update.applied.host-label',
    at: { call: 2, kind: 'field:metadata:text' },
    message: 'findById must return every field and the version as stored, but differs in metadata'
  }
]
