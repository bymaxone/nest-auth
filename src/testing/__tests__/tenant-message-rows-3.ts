/**
 * @fileoverview Part 3 of 11 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 3 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows3: readonly TenantMessageRow[] = [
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
  },
  {
    name: 'write.create.concurrent.domain',
    at: { call: 1, kind: 'reject:text' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.create.concurrent.domain',
    at: { call: 1, kind: 'accept' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.create.concurrent.domain-case',
    at: { call: 1, kind: 'reject:id' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.create.concurrent.domain-case',
    at: { call: 1, kind: 'reject:hostLabel' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.create.concurrent.domain-case',
    at: { call: 1, kind: 'reject:text' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.create.concurrent.domain-case',
    at: { call: 1, kind: 'accept' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.not-found',
    at: { call: 0, kind: 'null' },
    message: 'update must answer not_found for an unknown id'
  },
  {
    name: 'write.update.not-found',
    at: { call: 0, kind: 'text' },
    message: 'update must answer not_found for an unknown id'
  },
  {
    name: 'write.update.stale',
    at: { call: 0, kind: 'text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.stale',
    at: { call: 0, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.stale',
    at: { call: 0, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.stale',
    at: { call: 0, kind: 'field:version:null' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.stale',
    at: { call: 0, kind: 'field:version:text' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.stale',
    at: { call: 1, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'write.update.stale',
    at: { call: 1, kind: 'field:id:null' },
    message: 'update must answer stale for a version that is not the stored one, above or below it'
  },
  {
    name: 'write.update.stale',
    at: { call: 1, kind: 'field:id:text' },
    message: 'update must answer stale for a version that is not the stored one, above or below it'
  },
  {
    name: 'write.update.stale',
    at: { call: 1, kind: 'field:displayName:null' },
    message: 'the arrangement must store a second version'
  },
  {
    name: 'write.update.stale',
    at: { call: 1, kind: 'field:displayName:text' },
    message: 'the arrangement must store a second version'
  },
  {
    name: 'write.update.stale',
    at: { call: 1, kind: 'field:version:null' },
    message: 'the arrangement must store a second version'
  },
  {
    name: 'write.update.stale',
    at: { call: 1, kind: 'field:version:text' },
    message: 'the arrangement must store a second version'
  },
  {
    name: 'write.update.stale',
    at: { call: 2, kind: 'null' },
    message: 'update must answer stale for a version that is not the stored one, above or below it'
  },
  {
    name: 'write.update.stale',
    at: { call: 2, kind: 'text' },
    message: 'update must answer stale for a version that is not the stored one, above or below it'
  },
  {
    name: 'write.update.stale',
    at: { call: 3, kind: 'null' },
    message: 'update must answer stale for a version that is not the stored one, above or below it'
  },
  {
    name: 'write.update.stale',
    at: { call: 3, kind: 'text' },
    message: 'update must answer stale for a version that is not the stored one, above or below it'
  },
  {
    name: 'write.update.stale',
    at: { call: 4, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.stale',
    at: { call: 4, kind: 'text' },
    message: 'a stale update must write nothing'
  },
  {
    name: 'write.update.stale',
    at: { call: 4, kind: 'field:displayName:null' },
    message: 'a stale update must write nothing'
  },
  {
    name: 'write.update.stale',
    at: { call: 4, kind: 'field:displayName:text' },
    message: 'a stale update must write nothing'
  },
  {
    name: 'write.update.stale',
    at: { call: 4, kind: 'field:version:null' },
    message: 'a stale update must write nothing'
  },
  {
    name: 'write.update.stale',
    at: { call: 4, kind: 'field:version:text' },
    message: 'a stale update must write nothing'
  },
  {
    name: 'write.update.applies',
    at: { call: 0, kind: 'text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.applies',
    at: { call: 0, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.applies',
    at: { call: 0, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.applies',
    at: { call: 0, kind: 'field:hostLabel:null' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.applies',
    at: { call: 0, kind: 'field:hostLabel:text' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.applies',
    at: { call: 0, kind: 'field:domains:text' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.applies',
    at: { call: 0, kind: 'field:domains:empty' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.applies',
    at: { call: 0, kind: 'field:domains:dup' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.applies',
    at: { call: 0, kind: 'field:status:null' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.applies',
    at: { call: 0, kind: 'field:status:text' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.applies',
    at: { call: 0, kind: 'field:createdAt:null' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.update.applies',
    at: { call: 0, kind: 'field:suspendedAt:null' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in suspendedAt'
  },
  {
    name: 'write.update.applies',
    at: { call: 0, kind: 'field:deletionScheduledFor:null' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in deletionScheduledFor'
  },
  {
    name: 'write.update.applies',
    at: { call: 0, kind: 'field:metadata:text' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in metadata'
  },
  {
    name: 'write.update.applies',
    at: { call: 0, kind: 'field:version:null' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.applies',
    at: { call: 0, kind: 'field:version:text' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:id:null' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:id:text' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:hostLabel:null' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:hostLabel:text' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:domains:text' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:domains:empty' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:domains:dup' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:displayName:null' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:displayName:text' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:status:null' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:status:text' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:createdAt:null' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:suspendedAt:null' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in suspendedAt'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:deletionScheduledFor:null' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in deletionScheduledFor'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:metadata:text' },
    message:
      'a row an update returns, from a patch that names only displayName, must hold every field as given, but differs in metadata'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:version:null' },
    message: 'an applied update must bump the version by exactly 1'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:version:text' },
    message: 'an applied update must bump the version by exactly 1'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:id:null' },
    message:
      'a row an update stores, from a patch that names only displayName, must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:id:text' },
    message:
      'a row an update stores, from a patch that names only displayName, must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:hostLabel:null' },
    message:
      'a row an update stores, from a patch that names only displayName, must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:hostLabel:text' },
    message:
      'a row an update stores, from a patch that names only displayName, must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:domains:text' },
    message:
      'a row an update stores, from a patch that names only displayName, must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:domains:empty' },
    message:
      'a row an update stores, from a patch that names only displayName, must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:domains:dup' },
    message:
      'a row an update stores, from a patch that names only displayName, must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:displayName:null' },
    message:
      'a row an update stores, from a patch that names only displayName, must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:displayName:text' },
    message:
      'a row an update stores, from a patch that names only displayName, must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:status:null' },
    message:
      'a row an update stores, from a patch that names only displayName, must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:status:text' },
    message:
      'a row an update stores, from a patch that names only displayName, must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:createdAt:null' },
    message:
      'a row an update stores, from a patch that names only displayName, must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:suspendedAt:null' },
    message:
      'a row an update stores, from a patch that names only displayName, must hold every field as given, but differs in suspendedAt'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:deletionScheduledFor:null' },
    message:
      'a row an update stores, from a patch that names only displayName, must hold every field as given, but differs in deletionScheduledFor'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:metadata:text' },
    message:
      'a row an update stores, from a patch that names only displayName, must hold every field as given, but differs in metadata'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:version:null' },
    message: 'the stored row must be the one update returned'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:version:text' },
    message: 'the stored row must be the one update returned'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 0, kind: 'text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 0, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 0, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 0, kind: 'field:version:null' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 0, kind: 'field:version:text' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 1, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 1, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 1, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 1, kind: 'field:version:null' },
    message: 'an update of domains must bump the version by exactly 1'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 1, kind: 'field:version:text' },
    message: 'an update of domains must bump the version by exactly 1'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 2, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 2, kind: 'text' },
    message: 'the stored version must be the one an update of domains returned'
  }
]
