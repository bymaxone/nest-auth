/**
 * @fileoverview Part 2 of 19 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 2 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows2: readonly TenantMessageRow[] = [
  {
    name: 'write.create.stores-status',
    at: { call: 0, kind: 'field:hostLabel:null' },
    message:
      'the row create returns for a suspended tenant must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 0, kind: 'field:hostLabel:text' },
    message:
      'the row create returns for a suspended tenant must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 0, kind: 'field:domains:text' },
    message:
      'the row create returns for a suspended tenant must hold every field as given, but differs in domains'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 0, kind: 'field:domains:empty' },
    message:
      'the row create returns for a suspended tenant must hold every field as given, but differs in domains'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 0, kind: 'field:domains:dup' },
    message:
      'the row create returns for a suspended tenant must hold every field as given, but differs in domains'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 0, kind: 'field:displayName:null' },
    message:
      'the row create returns for a suspended tenant must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 0, kind: 'field:displayName:text' },
    message:
      'the row create returns for a suspended tenant must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 0, kind: 'field:status:null' },
    message:
      'the row create returns for a suspended tenant must hold every field as given, but differs in status'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 0, kind: 'field:status:text' },
    message:
      'the row create returns for a suspended tenant must hold every field as given, but differs in status'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 0, kind: 'field:createdAt:null' },
    message:
      'the row create returns for a suspended tenant must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 0, kind: 'field:suspendedAt:null' },
    message:
      'the row create returns for a suspended tenant must hold every field as given, but differs in suspendedAt'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 0, kind: 'field:metadata:text' },
    message:
      'the row create returns for a suspended tenant must hold every field as given, but differs in metadata'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 1, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 1, kind: 'field:id:null' },
    message:
      'the row create stores for a suspended tenant must hold every field as given, but differs in id'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 1, kind: 'field:id:text' },
    message:
      'the row create stores for a suspended tenant must hold every field as given, but differs in id'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 1, kind: 'field:hostLabel:null' },
    message:
      'the row create stores for a suspended tenant must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 1, kind: 'field:hostLabel:text' },
    message:
      'the row create stores for a suspended tenant must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 1, kind: 'field:domains:text' },
    message:
      'the row create stores for a suspended tenant must hold every field as given, but differs in domains'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 1, kind: 'field:domains:empty' },
    message:
      'the row create stores for a suspended tenant must hold every field as given, but differs in domains'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 1, kind: 'field:domains:dup' },
    message:
      'the row create stores for a suspended tenant must hold every field as given, but differs in domains'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 1, kind: 'field:displayName:null' },
    message:
      'the row create stores for a suspended tenant must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 1, kind: 'field:displayName:text' },
    message:
      'the row create stores for a suspended tenant must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 1, kind: 'field:status:null' },
    message:
      'the row create stores for a suspended tenant must hold every field as given, but differs in status'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 1, kind: 'field:status:text' },
    message:
      'the row create stores for a suspended tenant must hold every field as given, but differs in status'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 1, kind: 'field:createdAt:null' },
    message:
      'the row create stores for a suspended tenant must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 1, kind: 'field:suspendedAt:null' },
    message:
      'the row create stores for a suspended tenant must hold every field as given, but differs in suspendedAt'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 1, kind: 'field:metadata:text' },
    message:
      'the row create stores for a suspended tenant must hold every field as given, but differs in metadata'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 2, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 2, kind: 'field:id:null' },
    message:
      'the row create returns for a pending_deletion tenant must hold every field as given, but differs in id'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 2, kind: 'field:id:text' },
    message:
      'the row create returns for a pending_deletion tenant must hold every field as given, but differs in id'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 2, kind: 'field:hostLabel:null' },
    message:
      'the row create returns for a pending_deletion tenant must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 2, kind: 'field:hostLabel:text' },
    message:
      'the row create returns for a pending_deletion tenant must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 2, kind: 'field:domains:text' },
    message:
      'the row create returns for a pending_deletion tenant must hold every field as given, but differs in domains'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 2, kind: 'field:domains:empty' },
    message:
      'the row create returns for a pending_deletion tenant must hold every field as given, but differs in domains'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 2, kind: 'field:domains:dup' },
    message:
      'the row create returns for a pending_deletion tenant must hold every field as given, but differs in domains'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 2, kind: 'field:displayName:null' },
    message:
      'the row create returns for a pending_deletion tenant must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 2, kind: 'field:displayName:text' },
    message:
      'the row create returns for a pending_deletion tenant must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 2, kind: 'field:status:null' },
    message:
      'the row create returns for a pending_deletion tenant must hold every field as given, but differs in status'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 2, kind: 'field:status:text' },
    message:
      'the row create returns for a pending_deletion tenant must hold every field as given, but differs in status'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 2, kind: 'field:createdAt:null' },
    message:
      'the row create returns for a pending_deletion tenant must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 2, kind: 'field:suspendedAt:null' },
    message:
      'the row create returns for a pending_deletion tenant must hold every field as given, but differs in suspendedAt'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 2, kind: 'field:deletionScheduledFor:null' },
    message:
      'the row create returns for a pending_deletion tenant must hold every field as given, but differs in deletionScheduledFor'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 2, kind: 'field:metadata:text' },
    message:
      'the row create returns for a pending_deletion tenant must hold every field as given, but differs in metadata'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 3, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 3, kind: 'field:id:null' },
    message:
      'the row create stores for a pending_deletion tenant must hold every field as given, but differs in id'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 3, kind: 'field:id:text' },
    message:
      'the row create stores for a pending_deletion tenant must hold every field as given, but differs in id'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 3, kind: 'field:hostLabel:null' },
    message:
      'the row create stores for a pending_deletion tenant must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 3, kind: 'field:hostLabel:text' },
    message:
      'the row create stores for a pending_deletion tenant must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 3, kind: 'field:domains:text' },
    message:
      'the row create stores for a pending_deletion tenant must hold every field as given, but differs in domains'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 3, kind: 'field:domains:empty' },
    message:
      'the row create stores for a pending_deletion tenant must hold every field as given, but differs in domains'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 3, kind: 'field:domains:dup' },
    message:
      'the row create stores for a pending_deletion tenant must hold every field as given, but differs in domains'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 3, kind: 'field:displayName:null' },
    message:
      'the row create stores for a pending_deletion tenant must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 3, kind: 'field:displayName:text' },
    message:
      'the row create stores for a pending_deletion tenant must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 3, kind: 'field:status:null' },
    message:
      'the row create stores for a pending_deletion tenant must hold every field as given, but differs in status'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 3, kind: 'field:status:text' },
    message:
      'the row create stores for a pending_deletion tenant must hold every field as given, but differs in status'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 3, kind: 'field:createdAt:null' },
    message:
      'the row create stores for a pending_deletion tenant must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 3, kind: 'field:suspendedAt:null' },
    message:
      'the row create stores for a pending_deletion tenant must hold every field as given, but differs in suspendedAt'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 3, kind: 'field:deletionScheduledFor:null' },
    message:
      'the row create stores for a pending_deletion tenant must hold every field as given, but differs in deletionScheduledFor'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 3, kind: 'field:metadata:text' },
    message:
      'the row create stores for a pending_deletion tenant must hold every field as given, but differs in metadata'
  },
  {
    name: 'write.create.conflict.id',
    at: { call: 0, kind: 'text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.create.conflict.id',
    at: { call: 0, kind: 'field:id:null' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.create.conflict.id',
    at: { call: 0, kind: 'field:id:text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.create.conflict.id',
    at: { call: 1, kind: 'reject:hostLabel' },
    message: 'a taken id must conflict on `id`'
  },
  {
    name: 'write.create.conflict.id',
    at: { call: 1, kind: 'reject:domain' },
    message: 'a taken id must conflict on `id`'
  },
  {
    name: 'write.create.conflict.id',
    at: { call: 1, kind: 'reject:text' },
    message: 'a unique collision must reject with tenantConflict(field)'
  },
  {
    name: 'write.create.conflict.id',
    at: { call: 1, kind: 'accept' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.create.conflict.host-label',
    at: { call: 0, kind: 'text' },
    message: 'a unique collision must reject with tenantConflict(field)'
  },
  {
    name: 'write.create.conflict.host-label',
    at: { call: 0, kind: 'field:hostLabel:null' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.create.conflict.host-label',
    at: { call: 0, kind: 'field:hostLabel:text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.create.conflict.host-label',
    at: { call: 1, kind: 'reject:id' },
    message: 'a taken label must conflict on `hostLabel`'
  },
  {
    name: 'write.create.conflict.host-label',
    at: { call: 1, kind: 'reject:domain' },
    message: 'a taken label must conflict on `hostLabel`'
  },
  {
    name: 'write.create.conflict.host-label',
    at: { call: 1, kind: 'reject:text' },
    message: 'a unique collision must reject with tenantConflict(field)'
  },
  {
    name: 'write.create.conflict.host-label',
    at: { call: 1, kind: 'accept' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.create.conflict.domain',
    at: { call: 0, kind: 'field:domains:text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.create.conflict.domain',
    at: { call: 0, kind: 'field:domains:empty' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.create.conflict.domain',
    at: { call: 1, kind: 'reject:id' },
    message: 'a taken domain, in any position, must conflict on `domain`'
  },
  {
    name: 'write.create.conflict.domain',
    at: { call: 1, kind: 'reject:hostLabel' },
    message: 'a taken domain, in any position, must conflict on `domain`'
  },
  {
    name: 'write.create.conflict.domain',
    at: { call: 1, kind: 'reject:text' },
    message: 'a unique collision must reject with tenantConflict(field)'
  },
  {
    name: 'write.create.conflict.domain',
    at: { call: 1, kind: 'accept' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.create.conflict-leaves-nothing',
    at: { call: 0, kind: 'field:domains:text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.create.conflict-leaves-nothing',
    at: { call: 0, kind: 'field:domains:empty' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.create.conflict-leaves-nothing',
    at: { call: 1, kind: 'reject:text' },
    message: 'a unique collision must reject with tenantConflict(field)'
  },
  {
    name: 'write.create.conflict-leaves-nothing',
    at: { call: 1, kind: 'accept' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.create.conflict-leaves-nothing',
    at: { call: 2, kind: 'text' },
    message: 'a rejected create must leave no row, no label and no domain behind'
  },
  {
    name: 'write.create.conflict-leaves-nothing',
    at: { call: 3, kind: 'text' },
    message: 'a rejected create must leave no row, no label and no domain behind'
  },
  {
    name: 'write.create.conflict-leaves-nothing',
    at: { call: 4, kind: 'text' },
    message: 'a rejected create must leave no row, no label and no domain behind'
  },
  {
    name: 'write.create.null-label-is-not-unique',
    at: { call: 0, kind: 'text' },
    message: 'tenants with no label must not collide with each other'
  },
  {
    name: 'write.create.null-label-is-not-unique',
    at: { call: 0, kind: 'field:hostLabel:text' },
    message: 'tenants with no label must not collide with each other'
  },
  {
    name: 'write.create.null-label-is-not-unique',
    at: { call: 1, kind: 'text' },
    message: 'tenants with no label must not collide with each other'
  },
  {
    name: 'write.create.null-label-is-not-unique',
    at: { call: 1, kind: 'field:hostLabel:text' },
    message: 'tenants with no label must not collide with each other'
  },
  {
    name: 'write.create.concurrent',
    at: { call: 1, kind: 'reject:hostLabel' },
    message: 'the loser of a race for one id must reject with tenantConflict naming `id`'
  },
  {
    name: 'write.create.concurrent',
    at: { call: 1, kind: 'reject:domain' },
    message: 'the loser of a race for one id must reject with tenantConflict naming `id`'
  },
  {
    name: 'write.create.concurrent',
    at: { call: 1, kind: 'reject:text' },
    message: 'the loser of a race for one id must reject with tenantConflict naming `id`'
  },
  {
    name: 'write.create.concurrent',
    at: { call: 1, kind: 'accept' },
    message: 'concurrent writes that take one id must have exactly one winner, not 2'
  },
  {
    name: 'write.create.concurrent.host-label',
    at: { call: 1, kind: 'reject:id' },
    message:
      'the loser of a race for one hostLabel must reject with tenantConflict naming `hostLabel`'
  },
  {
    name: 'write.create.concurrent.host-label',
    at: { call: 1, kind: 'reject:domain' },
    message:
      'the loser of a race for one hostLabel must reject with tenantConflict naming `hostLabel`'
  },
  {
    name: 'write.create.concurrent.host-label',
    at: { call: 1, kind: 'reject:text' },
    message:
      'the loser of a race for one hostLabel must reject with tenantConflict naming `hostLabel`'
  },
  {
    name: 'write.create.concurrent.host-label',
    at: { call: 1, kind: 'accept' },
    message: 'concurrent writes that take one hostLabel must have exactly one winner, not 2'
  },
  {
    name: 'write.create.concurrent.domain',
    at: { call: 1, kind: 'reject:id' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.create.concurrent.domain',
    at: { call: 1, kind: 'reject:hostLabel' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  }
]
