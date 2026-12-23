/**
 * @fileoverview Part 3 of 4 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

export const tenantMessageRows3: readonly TenantMessageRow[] = [
  {
    name: 'write.update.status-fields',
    at: { call: 0, kind: 'field:version:null' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 0, kind: 'field:version:text' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 1, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 1, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 1, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 1, kind: 'field:status:null' },
    message: 'update must store status and suspendedAt'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 1, kind: 'field:status:text' },
    message: 'update must store status and suspendedAt'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 1, kind: 'field:suspendedAt:null' },
    message: 'update must store status and suspendedAt'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 1, kind: 'field:version:null' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 1, kind: 'field:version:text' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:suspendedAt:null' },
    message: 'update must store deletionScheduledFor and keep suspendedAt'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:deletionScheduledFor:null' },
    message: 'update must store deletionScheduledFor and keep suspendedAt'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:version:null' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:version:text' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:status:null' },
    message: 'a null instant in a patch must clear it'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:status:text' },
    message: 'a null instant in a patch must clear it'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:suspendedAt:text' },
    message: 'a null instant in a patch must clear it'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:deletionScheduledFor:text' },
    message: 'a null instant in a patch must clear it'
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
    at: { call: 2, kind: 'reject:id' },
    message: 'taking a held label must conflict on `hostLabel`'
  },
  {
    name: 'write.update.conflict',
    at: { call: 2, kind: 'reject:domain' },
    message: 'taking a held label must conflict on `hostLabel`'
  },
  {
    name: 'write.update.conflict',
    at: { call: 2, kind: 'reject:text' },
    message: 'a unique collision must reject with tenantConflict(field)'
  },
  {
    name: 'write.update.conflict',
    at: { call: 2, kind: 'accept' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 3, kind: 'reject:id' },
    message: 'taking a held domain must conflict on `domain`'
  },
  {
    name: 'write.update.conflict',
    at: { call: 3, kind: 'reject:hostLabel' },
    message: 'taking a held domain must conflict on `domain`'
  },
  {
    name: 'write.update.conflict',
    at: { call: 3, kind: 'reject:text' },
    message: 'a unique collision must reject with tenantConflict(field)'
  },
  {
    name: 'write.update.conflict',
    at: { call: 3, kind: 'accept' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 4, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.conflict',
    at: { call: 4, kind: 'text' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 4, kind: 'field:hostLabel:null' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 4, kind: 'field:hostLabel:text' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 4, kind: 'field:version:null' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 4, kind: 'field:version:text' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 0, kind: 'text' },
    message: 'two updates with one version must have one winner and one stale'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 0, kind: 'field:id:null' },
    message: 'two updates with one version must have one winner and one stale'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 0, kind: 'field:id:text' },
    message: 'two updates with one version must have one winner and one stale'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 0, kind: 'field:version:null' },
    message: 'two updates with one version must have one winner and one stale'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 0, kind: 'field:version:text' },
    message: 'two updates with one version must have one winner and one stale'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 1, kind: 'null' },
    message: 'two updates with one version must have one winner and one stale'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 1, kind: 'text' },
    message: 'two updates with one version must have one winner and one stale'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 1, kind: 'field:displayName:null' },
    message: 'exactly one of two concurrent updates must be written'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 1, kind: 'field:displayName:text' },
    message: 'exactly one of two concurrent updates must be written'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 1, kind: 'field:version:null' },
    message: 'two updates with one version must have one winner and one stale'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 1, kind: 'field:version:text' },
    message: 'two updates with one version must have one winner and one stale'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 2, kind: 'null' },
    message: 'two updates with one version must have one winner and one stale'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 2, kind: 'text' },
    message: 'two updates with one version must have one winner and one stale'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 3, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 3, kind: 'text' },
    message: 'exactly one of two concurrent updates must be written'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 3, kind: 'field:displayName:null' },
    message: 'exactly one of two concurrent updates must be written'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 3, kind: 'field:displayName:text' },
    message: 'exactly one of two concurrent updates must be written'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 3, kind: 'field:version:null' },
    message: 'exactly one of two concurrent updates must be written'
  },
  {
    name: 'write.update.concurrent',
    at: { call: 3, kind: 'field:version:text' },
    message: 'exactly one of two concurrent updates must be written'
  },
  {
    name: 'list.order',
    at: { call: 0, kind: 'text' },
    message: 'list must return the newest first'
  },
  {
    name: 'list.order',
    at: { call: 0, kind: 'field:id:null' },
    message: 'list must return the newest first'
  },
  {
    name: 'list.order',
    at: { call: 0, kind: 'field:id:text' },
    message: 'list must return the newest first'
  },
  {
    name: 'list.order',
    at: { call: 1, kind: 'text' },
    message: 'list must return the newest first'
  },
  {
    name: 'list.order',
    at: { call: 1, kind: 'field:id:null' },
    message: 'list must return the newest first'
  },
  {
    name: 'list.order',
    at: { call: 1, kind: 'field:id:text' },
    message: 'list must return the newest first'
  },
  {
    name: 'list.order',
    at: { call: 2, kind: 'text' },
    message: 'list must return the newest first'
  },
  {
    name: 'list.order',
    at: { call: 2, kind: 'field:id:null' },
    message: 'list must return the newest first'
  },
  {
    name: 'list.order',
    at: { call: 2, kind: 'field:id:text' },
    message: 'list must return the newest first'
  },
  {
    name: 'list.order',
    at: { call: 3, kind: 'field:items:text' },
    message: 'list must return the newest first'
  },
  {
    name: 'list.order',
    at: { call: 3, kind: 'field:items:empty' },
    message: 'list must return the newest first'
  },
  {
    name: 'list.order',
    at: { call: 3, kind: 'field:items:rev' },
    message: 'list must return the newest first'
  },
  {
    name: 'list.order',
    at: { call: 3, kind: 'field:items:dup' },
    message: 'list must return the newest first'
  },
  {
    name: 'list.order',
    at: { call: 3, kind: 'field:nextCursor:text' },
    message: 'list must return the newest first'
  },
  {
    name: 'list.order-ties',
    at: { call: 0, kind: 'text' },
    message: 'rows created at one instant must be ordered by id, largest first'
  },
  {
    name: 'list.order-ties',
    at: { call: 0, kind: 'field:id:null' },
    message: 'rows created at one instant must be ordered by id, largest first'
  },
  {
    name: 'list.order-ties',
    at: { call: 0, kind: 'field:id:text' },
    message: 'rows created at one instant must be ordered by id, largest first'
  },
  {
    name: 'list.order-ties',
    at: { call: 1, kind: 'text' },
    message: 'rows created at one instant must be ordered by id, largest first'
  },
  {
    name: 'list.order-ties',
    at: { call: 1, kind: 'field:id:null' },
    message: 'rows created at one instant must be ordered by id, largest first'
  },
  {
    name: 'list.order-ties',
    at: { call: 1, kind: 'field:id:text' },
    message: 'rows created at one instant must be ordered by id, largest first'
  },
  {
    name: 'list.order-ties',
    at: { call: 2, kind: 'field:items:text' },
    message: 'rows created at one instant must be ordered by id, largest first'
  },
  {
    name: 'list.order-ties',
    at: { call: 2, kind: 'field:items:empty' },
    message: 'rows created at one instant must be ordered by id, largest first'
  },
  {
    name: 'list.order-ties',
    at: { call: 2, kind: 'field:items:rev' },
    message: 'rows created at one instant must be ordered by id, largest first'
  },
  {
    name: 'list.order-ties',
    at: { call: 2, kind: 'field:items:dup' },
    message: 'rows created at one instant must be ordered by id, largest first'
  },
  {
    name: 'list.order-ties',
    at: { call: 2, kind: 'field:nextCursor:text' },
    message: 'rows created at one instant must be ordered by id, largest first'
  },
  {
    name: 'list.paging',
    at: { call: 0, kind: 'text' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 0, kind: 'field:id:null' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 0, kind: 'field:id:text' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 1, kind: 'text' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 1, kind: 'field:id:null' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 1, kind: 'field:id:text' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 2, kind: 'text' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 2, kind: 'field:id:null' },
    message: 'paging must return every row once'
  }
]
