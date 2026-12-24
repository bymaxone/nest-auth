/**
 * @fileoverview Part 2 of 5 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 2 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows2: readonly TenantMessageRow[] = [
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
    at: { call: 1, kind: 'accept' },
    message: 'two concurrent creates of one id must have exactly one winner, not 2'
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
    message: 'update must leave the fields it was not given'
  },
  {
    name: 'write.update.applies',
    at: { call: 0, kind: 'field:hostLabel:text' },
    message: 'update must leave the fields it was not given'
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
    at: { call: 1, kind: 'field:hostLabel:null' },
    message: 'update must leave the fields it was not given'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:hostLabel:text' },
    message: 'update must leave the fields it was not given'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:displayName:null' },
    message: 'update must store the field'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:displayName:text' },
    message: 'update must store the field'
  },
  {
    name: 'write.update.applies',
    at: { call: 1, kind: 'field:metadata:text' },
    message: 'update must leave the fields it was not given'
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
    at: { call: 2, kind: 'text' },
    message: 'the stored row must be the one update returned'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:displayName:null' },
    message: 'the stored row must be the one update returned'
  },
  {
    name: 'write.update.applies',
    at: { call: 2, kind: 'field:displayName:text' },
    message: 'the stored row must be the one update returned'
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
    name: 'write.update.replaces-lists',
    at: { call: 0, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 0, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 0, kind: 'field:metadata:text' },
    message: 'create must store the metadata given'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 0, kind: 'field:version:null' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 0, kind: 'field:version:text' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'field:domains:text' },
    message: 'domains in a patch must replace the old list'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'field:domains:empty' },
    message: 'domains in a patch must replace the old list'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'field:domains:dup' },
    message: 'domains in a patch must replace the old list'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'field:metadata:text' },
    message: 'metadata in a patch must replace the old metadata'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 2, kind: 'text' },
    message: 'a domain given up must stop resolving'
  },
  {
    name: 'write.update.keeps-own-values',
    at: { call: 0, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.keeps-own-values',
    at: { call: 0, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.keeps-own-values',
    at: { call: 0, kind: 'field:version:null' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.keeps-own-values',
    at: { call: 0, kind: 'field:version:text' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.keeps-own-values',
    at: { call: 1, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'write.update.keeps-own-values',
    at: { call: 1, kind: 'field:hostLabel:null' },
    message: 'an update that keeps the values the tenant already owns must apply, not conflict'
  },
  {
    name: 'write.update.keeps-own-values',
    at: { call: 1, kind: 'field:hostLabel:text' },
    message: 'an update that keeps the values the tenant already owns must apply, not conflict'
  },
  {
    name: 'write.update.keeps-own-values',
    at: { call: 1, kind: 'field:domains:text' },
    message: 'an update that keeps the values the tenant already owns must apply, not conflict'
  },
  {
    name: 'write.update.keeps-own-values',
    at: { call: 1, kind: 'field:domains:empty' },
    message: 'an update that keeps the values the tenant already owns must apply, not conflict'
  },
  {
    name: 'write.update.keeps-own-values',
    at: { call: 1, kind: 'field:domains:dup' },
    message: 'an update that keeps the values the tenant already owns must apply, not conflict'
  },
  {
    name: 'write.update.keeps-own-values',
    at: { call: 2, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.keeps-own-values',
    at: { call: 2, kind: 'text' },
    message: 'the added domain must resolve to the tenant'
  },
  {
    name: 'write.update.keeps-own-values',
    at: { call: 2, kind: 'field:id:null' },
    message: 'the added domain must resolve to the tenant'
  },
  {
    name: 'write.update.keeps-own-values',
    at: { call: 2, kind: 'field:id:text' },
    message: 'the added domain must resolve to the tenant'
  },
  {
    name: 'write.update.frees-label',
    at: { call: 0, kind: 'text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.frees-label',
    at: { call: 0, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.frees-label',
    at: { call: 0, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.frees-label',
    at: { call: 0, kind: 'field:version:null' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.frees-label',
    at: { call: 0, kind: 'field:version:text' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'write.update.frees-label',
    at: { call: 1, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'write.update.frees-label',
    at: { call: 2, kind: 'text' },
    message: 'the old label must stop resolving'
  },
  {
    name: 'write.update.frees-label',
    at: { call: 3, kind: 'text' },
    message: 'a label given up must be free for another tenant'
  },
  {
    name: 'write.update.frees-label',
    at: { call: 3, kind: 'field:hostLabel:null' },
    message: 'a label given up must be free for another tenant'
  },
  {
    name: 'write.update.frees-label',
    at: { call: 3, kind: 'field:hostLabel:text' },
    message: 'a label given up must be free for another tenant'
  },
  {
    name: 'write.update.clears-label',
    at: { call: 0, kind: 'text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.clears-label',
    at: { call: 0, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.clears-label',
    at: { call: 0, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  }
]
