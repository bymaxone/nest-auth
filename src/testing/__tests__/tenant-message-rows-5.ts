/**
 * @fileoverview Part 5 of 14 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 5 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows5: readonly TenantMessageRow[] = [
  {
    name: 'write.update.status-fields',
    at: { call: 4, kind: 'field:displayName:null' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 4, kind: 'field:displayName:text' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 4, kind: 'field:status:null' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 4, kind: 'field:status:text' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 4, kind: 'field:createdAt:null' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 4, kind: 'field:suspendedAt:null' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in suspendedAt'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 4, kind: 'field:deletionScheduledFor:null' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in deletionScheduledFor'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 4, kind: 'field:metadata:text' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in metadata'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 5, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 5, kind: 'field:id:null' },
    message: 'a row stored by a clearing update must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 5, kind: 'field:id:text' },
    message: 'a row stored by a clearing update must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 5, kind: 'field:hostLabel:null' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 5, kind: 'field:hostLabel:text' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 5, kind: 'field:domains:text' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 5, kind: 'field:domains:empty' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 5, kind: 'field:domains:dup' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 5, kind: 'field:displayName:null' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 5, kind: 'field:displayName:text' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 5, kind: 'field:status:null' },
    message: 'a null instant in a patch must clear it'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 5, kind: 'field:status:text' },
    message: 'a null instant in a patch must clear it'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 5, kind: 'field:createdAt:null' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 5, kind: 'field:suspendedAt:text' },
    message: 'a null instant in a patch must clear it'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 5, kind: 'field:deletionScheduledFor:text' },
    message: 'a null instant in a patch must clear it'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 5, kind: 'field:metadata:text' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in metadata'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 6, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 6, kind: 'field:id:null' },
    message: 'a row stored by a clearing update must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 6, kind: 'field:id:text' },
    message: 'a row stored by a clearing update must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 6, kind: 'field:hostLabel:null' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 6, kind: 'field:hostLabel:text' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 6, kind: 'field:domains:text' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 6, kind: 'field:domains:empty' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 6, kind: 'field:domains:dup' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 6, kind: 'field:displayName:null' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 6, kind: 'field:displayName:text' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 6, kind: 'field:status:null' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 6, kind: 'field:status:text' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 6, kind: 'field:createdAt:null' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 6, kind: 'field:metadata:text' },
    message:
      'a row stored by a clearing update must hold every field as given, but differs in metadata'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 0, kind: 'field:domains:text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 0, kind: 'field:domains:empty' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 1, kind: 'text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 1, kind: 'field:id:null' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 1, kind: 'field:id:text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 1, kind: 'field:hostLabel:null' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 1, kind: 'field:hostLabel:text' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 1, kind: 'field:domains:text' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 1, kind: 'field:domains:empty' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 1, kind: 'field:domains:dup' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 1, kind: 'field:displayName:null' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 1, kind: 'field:displayName:text' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 1, kind: 'field:status:null' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 1, kind: 'field:status:text' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 1, kind: 'field:createdAt:null' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 1, kind: 'field:metadata:text' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in metadata'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 1, kind: 'field:version:null' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 1, kind: 'field:version:text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 2, kind: 'reject:id' },
    message: 'a patch that takes a held domain among several changes must conflict on `domain`'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 2, kind: 'reject:hostLabel' },
    message: 'a patch that takes a held domain among several changes must conflict on `domain`'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 2, kind: 'reject:text' },
    message: 'a unique collision must reject with tenantConflict(field)'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 2, kind: 'accept' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 3, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 3, kind: 'field:id:null' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 3, kind: 'field:id:text' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 3, kind: 'field:hostLabel:null' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 3, kind: 'field:hostLabel:text' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 3, kind: 'field:domains:text' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 3, kind: 'field:domains:empty' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 3, kind: 'field:domains:dup' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 3, kind: 'field:displayName:null' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 3, kind: 'field:displayName:text' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 3, kind: 'field:status:null' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 3, kind: 'field:status:text' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 3, kind: 'field:createdAt:null' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 3, kind: 'field:metadata:text' },
    message:
      'a row whose update was refused for a conflict must hold every field as given, but differs in metadata'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 4, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 4, kind: 'text' },
    message: 'a refused update must not move the version'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 4, kind: 'field:version:null' },
    message: 'a refused update must not move the version'
  },
  {
    name: 'write.update.conflict-writes-nothing',
    at: { call: 4, kind: 'field:version:text' },
    message: 'a refused update must not move the version'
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
    name: 'write.update.concurrent.host-label',
    at: { call: 0, kind: 'text' },
    message: 'concurrent writes that take one hostLabel must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.host-label',
    at: { call: 0, kind: 'field:id:null' },
    message: 'concurrent writes that take one hostLabel must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.host-label',
    at: { call: 0, kind: 'field:id:text' },
    message: 'concurrent writes that take one hostLabel must have exactly one winner, not 2'
  }
]
