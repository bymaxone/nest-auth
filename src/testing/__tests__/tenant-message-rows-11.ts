/**
 * @fileoverview Part 11 of 19 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 11 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows11: readonly TenantMessageRow[] = [
  {
    name: 'write.create.conflict.domain-case',
    at: { call: 2, kind: 'reject:text' },
    message: 'a unique collision must reject with tenantConflict(field)'
  },
  {
    name: 'write.create.conflict.domain-case',
    at: { call: 2, kind: 'accept' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.create.concurrent.domain-case',
    at: { call: 2, kind: 'reject:id' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.create.concurrent.domain-case',
    at: { call: 2, kind: 'reject:hostLabel' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.create.concurrent.domain-case',
    at: { call: 2, kind: 'reject:text' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.create.concurrent.domain-case',
    at: { call: 2, kind: 'accept' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.conflict',
    at: { call: 0, kind: 'text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 0, kind: 'field:hostLabel:null' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 0, kind: 'field:hostLabel:text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 0, kind: 'field:domains:text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 0, kind: 'field:domains:empty' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 1, kind: 'text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 1, kind: 'field:id:null' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 1, kind: 'field:id:text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 1, kind: 'field:hostLabel:null' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 1, kind: 'field:hostLabel:text' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 1, kind: 'field:domains:empty' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 1, kind: 'field:domains:dup' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 1, kind: 'field:version:null' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 1, kind: 'field:version:text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 4, kind: 'reject:id' },
    message: 'taking a held label must conflict on `hostLabel`'
  },
  {
    name: 'write.update.conflict',
    at: { call: 4, kind: 'reject:domain' },
    message: 'taking a held label must conflict on `hostLabel`'
  },
  {
    name: 'write.update.conflict',
    at: { call: 4, kind: 'reject:text' },
    message: 'a unique collision must reject with tenantConflict(field)'
  },
  {
    name: 'write.update.conflict',
    at: { call: 4, kind: 'accept' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 5, kind: 'reject:id' },
    message: 'taking a held domain must conflict on `domain`'
  },
  {
    name: 'write.update.conflict',
    at: { call: 5, kind: 'reject:hostLabel' },
    message: 'taking a held domain must conflict on `domain`'
  },
  {
    name: 'write.update.conflict',
    at: { call: 5, kind: 'reject:text' },
    message: 'a unique collision must reject with tenantConflict(field)'
  },
  {
    name: 'write.update.conflict',
    at: { call: 5, kind: 'accept' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 6, kind: 'reject:id' },
    message: 'domains must be unique case-insensitively on update too'
  },
  {
    name: 'write.update.conflict',
    at: { call: 6, kind: 'reject:hostLabel' },
    message: 'domains must be unique case-insensitively on update too'
  },
  {
    name: 'write.update.conflict',
    at: { call: 6, kind: 'reject:text' },
    message: 'a unique collision must reject with tenantConflict(field)'
  },
  {
    name: 'write.update.conflict',
    at: { call: 6, kind: 'accept' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 7, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.conflict',
    at: { call: 7, kind: 'field:hostLabel:null' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 7, kind: 'field:hostLabel:text' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 7, kind: 'field:domains:empty' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 7, kind: 'field:domains:dup' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 7, kind: 'field:version:null' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 7, kind: 'field:version:text' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 0, kind: 'text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 0, kind: 'field:id:null' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 0, kind: 'field:id:text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 0, kind: 'field:version:null' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 0, kind: 'field:version:text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 1, kind: 'text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 1, kind: 'field:id:null' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 1, kind: 'field:id:text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 1, kind: 'field:version:null' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 1, kind: 'field:version:text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 5, kind: 'reject:id' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 5, kind: 'reject:hostLabel' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 5, kind: 'reject:text' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 5, kind: 'accept' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'list.no-search',
    at: { call: 0, kind: 'text' },
    message: 'a list without a search must return the newest rows first'
  },
  {
    name: 'list.no-search.status',
    at: { call: 0, kind: 'text' },
    message: 'a list without a search must drop the rows of the other statuses'
  },
  {
    name: 'list.no-search.status',
    at: { call: 1, kind: 'text' },
    message: 'a list without a search must keep only the rows of the status'
  },
  {
    name: 'list.no-search.pages',
    at: { call: 0, kind: 'text' },
    message:
      'following the cursor of a list without a search must return each newest row once, in order'
  },
  {
    name: 'list.no-search.pages',
    at: { call: 3, kind: 'field:items:text' },
    message: 'a page of one row must hold one row'
  },
  {
    name: 'list.no-search.pages',
    at: { call: 3, kind: 'field:nextCursor:null' },
    message: 'a list that holds more rows must give a cursor'
  },
  {
    name: 'list.keyset-while-writing',
    at: { call: 0, kind: 'text' },
    message:
      'a cursor taken before a newer tenant was created must return every older row exactly once'
  },
  {
    name: 'list.keyset-while-writing',
    at: { call: 3, kind: 'field:nextCursor:null' },
    message: 'the arrangement must leave a second page'
  },
  {
    name: 'write.race.create-update.domain',
    at: { call: 0, kind: 'text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.race.create-update.domain',
    at: { call: 2, kind: 'reject:id' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.race.create-update.host-label',
    at: { call: 0, kind: 'text' },
    message: 'concurrent writes that take one hostLabel must have exactly one winner, not 2'
  },
  {
    name: 'write.race.create-update.host-label',
    at: { call: 2, kind: 'reject:id' },
    message:
      'the loser of a race for one hostLabel must reject with tenantConflict naming `hostLabel`'
  },
  {
    name: 'state.create.applied',
    at: { call: 0, kind: 'null' },
    message: 'the row create returns must return the stored tenant, and it returned null'
  },
  {
    name: 'state.create.applied',
    at: { call: 0, kind: 'field:id:null' },
    message:
      'the row create returns must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.create.applied',
    at: { call: 0, kind: 'field:hostLabel:null' },
    message:
      'the row create returns must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.create.applied',
    at: { call: 0, kind: 'field:domains:text' },
    message:
      'the row create returns must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.create.applied',
    at: { call: 0, kind: 'field:displayName:null' },
    message:
      'the row create returns must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.create.applied',
    at: { call: 0, kind: 'field:status:null' },
    message:
      'the row create returns must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.create.applied',
    at: { call: 0, kind: 'field:createdAt:null' },
    message:
      'the row create returns must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.create.applied',
    at: { call: 0, kind: 'field:suspendedAt:null' },
    message:
      'the row create returns must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.create.applied',
    at: { call: 0, kind: 'field:deletionScheduledFor:null' },
    message:
      'the row create returns must return every field and the version as stored, but differs in deletionScheduledFor'
  },
  {
    name: 'state.create.applied',
    at: { call: 0, kind: 'field:metadata:text' },
    message:
      'the row create returns must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.create.applied',
    at: { call: 0, kind: 'field:version:null' },
    message:
      'the row create returns must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.create.applied',
    at: { call: 1, kind: 'null' },
    message: 'findById must return the stored tenant, and it returned null'
  },
  {
    name: 'state.create.applied',
    at: { call: 1, kind: 'field:id:null' },
    message: 'findById must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.create.applied',
    at: { call: 1, kind: 'field:hostLabel:null' },
    message: 'findById must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.create.applied',
    at: { call: 1, kind: 'field:domains:text' },
    message: 'findById must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.create.applied',
    at: { call: 1, kind: 'field:displayName:null' },
    message:
      'findById must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.create.applied',
    at: { call: 1, kind: 'field:status:null' },
    message: 'findById must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.create.applied',
    at: { call: 1, kind: 'field:createdAt:null' },
    message: 'findById must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.create.applied',
    at: { call: 1, kind: 'field:suspendedAt:null' },
    message:
      'findById must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.create.applied',
    at: { call: 1, kind: 'field:deletionScheduledFor:null' },
    message:
      'findById must return every field and the version as stored, but differs in deletionScheduledFor'
  },
  {
    name: 'state.create.applied',
    at: { call: 1, kind: 'field:metadata:text' },
    message: 'findById must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.create.applied',
    at: { call: 1, kind: 'field:version:null' },
    message: 'findById must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.create.applied',
    at: { call: 2, kind: 'null' },
    message: 'findByHostLabel must return the stored tenant, and it returned null'
  },
  {
    name: 'state.create.applied',
    at: { call: 2, kind: 'field:id:null' },
    message: 'findByHostLabel must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.create.applied',
    at: { call: 2, kind: 'field:hostLabel:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.create.applied',
    at: { call: 2, kind: 'field:domains:text' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.create.applied',
    at: { call: 2, kind: 'field:displayName:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.create.applied',
    at: { call: 2, kind: 'field:status:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.create.applied',
    at: { call: 2, kind: 'field:createdAt:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.create.applied',
    at: { call: 2, kind: 'field:suspendedAt:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.create.applied',
    at: { call: 2, kind: 'field:deletionScheduledFor:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in deletionScheduledFor'
  },
  {
    name: 'state.create.applied',
    at: { call: 2, kind: 'field:metadata:text' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.create.applied',
    at: { call: 2, kind: 'field:version:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.create.applied',
    at: { call: 3, kind: 'null' },
    message: 'findByDomain must return the stored tenant, and it returned null'
  },
  {
    name: 'state.create.applied',
    at: { call: 3, kind: 'field:id:null' },
    message: 'findByDomain must return every field and the version as stored, but differs in id'
  }
]
