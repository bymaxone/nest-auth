/**
 * @fileoverview Part 5 of 19 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 5 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows5: readonly TenantMessageRow[] = [
  {
    name: 'write.update.clears-label',
    at: { call: 2, kind: 'text' },
    message: 'a label cleared by a patch must stop resolving'
  },
  {
    name: 'write.update.clears-label',
    at: { call: 3, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.clears-label',
    at: { call: 3, kind: 'text' },
    message: 'a label cleared by a patch must be stored as cleared'
  },
  {
    name: 'write.update.clears-label',
    at: { call: 3, kind: 'field:hostLabel:text' },
    message: 'a label cleared by a patch must be stored as cleared'
  },
  {
    name: 'write.update.clears-domains',
    at: { call: 0, kind: 'text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.clears-domains',
    at: { call: 0, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.clears-domains',
    at: { call: 0, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.clears-domains',
    at: { call: 0, kind: 'field:domains:text' },
    message: 'a domain cleared by a patch must be free for another tenant'
  },
  {
    name: 'write.update.clears-domains',
    at: { call: 0, kind: 'field:version:null' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.clears-domains',
    at: { call: 0, kind: 'field:version:text' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.clears-domains',
    at: { call: 1, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'write.update.clears-domains',
    at: { call: 1, kind: 'field:domains:text' },
    message: 'an empty domain list in a patch must clear the list'
  },
  {
    name: 'write.update.clears-domains',
    at: { call: 2, kind: 'text' },
    message: 'a domain cleared by a patch must stop resolving'
  },
  {
    name: 'write.update.clears-domains',
    at: { call: 3, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.clears-domains',
    at: { call: 3, kind: 'field:domains:text' },
    message: 'the domains cleared by a patch must be stored as cleared'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 0, kind: 'text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 0, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 0, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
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
    message: 'a row stored by a suspending update must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 1, kind: 'field:id:text' },
    message: 'a row stored by a suspending update must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 1, kind: 'field:hostLabel:null' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 1, kind: 'field:hostLabel:text' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 1, kind: 'field:domains:text' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 1, kind: 'field:domains:empty' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 1, kind: 'field:domains:dup' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 1, kind: 'field:displayName:null' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 1, kind: 'field:displayName:text' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in displayName'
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
    at: { call: 1, kind: 'field:createdAt:null' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 1, kind: 'field:suspendedAt:null' },
    message: 'update must store status and suspendedAt'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 1, kind: 'field:metadata:text' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in metadata'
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
    at: { call: 2, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:id:null' },
    message: 'a row stored by a suspending update must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:id:text' },
    message: 'a row stored by a suspending update must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:hostLabel:null' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:hostLabel:text' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:domains:text' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:domains:empty' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:domains:dup' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:displayName:null' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:displayName:text' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:status:null' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:status:text' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:createdAt:null' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:suspendedAt:null' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in suspendedAt'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 2, kind: 'field:metadata:text' },
    message:
      'a row stored by a suspending update must hold every field as given, but differs in metadata'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:id:null' },
    message: 'a row stored by a scheduling update must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:id:text' },
    message: 'a row stored by a scheduling update must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:hostLabel:null' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:hostLabel:text' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:domains:text' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:domains:empty' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:domains:dup' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:displayName:null' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:displayName:text' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:status:null' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:status:text' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:createdAt:null' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:suspendedAt:null' },
    message: 'update must store deletionScheduledFor and keep suspendedAt'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:deletionScheduledFor:null' },
    message: 'update must store deletionScheduledFor and keep suspendedAt'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:metadata:text' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in metadata'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:version:null' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 3, kind: 'field:version:text' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.status-fields',
    at: { call: 4, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 4, kind: 'field:id:null' },
    message: 'a row stored by a scheduling update must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 4, kind: 'field:id:text' },
    message: 'a row stored by a scheduling update must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 4, kind: 'field:hostLabel:null' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 4, kind: 'field:hostLabel:text' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 4, kind: 'field:domains:text' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 4, kind: 'field:domains:empty' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.status-fields',
    at: { call: 4, kind: 'field:domains:dup' },
    message:
      'a row stored by a scheduling update must hold every field as given, but differs in domains'
  },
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
  }
]
