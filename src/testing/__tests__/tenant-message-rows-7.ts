/**
 * @fileoverview Part 7 of 11 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 7 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows7: readonly TenantMessageRow[] = [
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
  },
  {
    name: 'write.update.concurrent.host-label',
    at: { call: 0, kind: 'field:version:null' },
    message: 'concurrent writes that take one hostLabel must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.host-label',
    at: { call: 0, kind: 'field:version:text' },
    message: 'concurrent writes that take one hostLabel must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.host-label',
    at: { call: 1, kind: 'text' },
    message: 'concurrent writes that take one hostLabel must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.host-label',
    at: { call: 1, kind: 'field:id:null' },
    message: 'concurrent writes that take one hostLabel must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.host-label',
    at: { call: 1, kind: 'field:id:text' },
    message: 'concurrent writes that take one hostLabel must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.host-label',
    at: { call: 1, kind: 'field:version:null' },
    message: 'concurrent writes that take one hostLabel must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.host-label',
    at: { call: 1, kind: 'field:version:text' },
    message: 'concurrent writes that take one hostLabel must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.host-label',
    at: { call: 3, kind: 'reject:id' },
    message:
      'the loser of a race for one hostLabel must reject with tenantConflict naming `hostLabel`'
  },
  {
    name: 'write.update.concurrent.host-label',
    at: { call: 3, kind: 'reject:domain' },
    message:
      'the loser of a race for one hostLabel must reject with tenantConflict naming `hostLabel`'
  },
  {
    name: 'write.update.concurrent.host-label',
    at: { call: 3, kind: 'reject:text' },
    message:
      'the loser of a race for one hostLabel must reject with tenantConflict naming `hostLabel`'
  },
  {
    name: 'write.update.concurrent.host-label',
    at: { call: 3, kind: 'accept' },
    message: 'concurrent writes that take one hostLabel must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain',
    at: { call: 0, kind: 'text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain',
    at: { call: 0, kind: 'field:id:null' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain',
    at: { call: 0, kind: 'field:id:text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain',
    at: { call: 0, kind: 'field:version:null' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain',
    at: { call: 0, kind: 'field:version:text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain',
    at: { call: 1, kind: 'text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain',
    at: { call: 1, kind: 'field:id:null' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain',
    at: { call: 1, kind: 'field:id:text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain',
    at: { call: 1, kind: 'field:version:null' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain',
    at: { call: 1, kind: 'field:version:text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain',
    at: { call: 3, kind: 'reject:id' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.update.concurrent.domain',
    at: { call: 3, kind: 'reject:hostLabel' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.update.concurrent.domain',
    at: { call: 3, kind: 'reject:text' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.update.concurrent.domain',
    at: { call: 3, kind: 'accept' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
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
    at: { call: 3, kind: 'reject:id' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 3, kind: 'reject:hostLabel' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 3, kind: 'reject:text' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 3, kind: 'accept' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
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
    message:
      'rows created at one instant must be ordered by id, largest first, across pages of one row'
  },
  {
    name: 'list.order-ties',
    at: { call: 0, kind: 'field:id:null' },
    message:
      'rows created at one instant must be ordered by id, largest first, across pages of one row'
  },
  {
    name: 'list.order-ties',
    at: { call: 0, kind: 'field:id:text' },
    message:
      'rows created at one instant must be ordered by id, largest first, across pages of one row'
  },
  {
    name: 'list.order-ties',
    at: { call: 1, kind: 'text' },
    message:
      'rows created at one instant must be ordered by id, largest first, across pages of one row'
  },
  {
    name: 'list.order-ties',
    at: { call: 1, kind: 'field:id:null' },
    message:
      'rows created at one instant must be ordered by id, largest first, across pages of one row'
  },
  {
    name: 'list.order-ties',
    at: { call: 1, kind: 'field:id:text' },
    message:
      'rows created at one instant must be ordered by id, largest first, across pages of one row'
  },
  {
    name: 'list.order-ties',
    at: { call: 2, kind: 'field:items:text' },
    message:
      'rows created at one instant must be ordered by id, largest first, across pages of one row'
  },
  {
    name: 'list.order-ties',
    at: { call: 2, kind: 'field:items:empty' },
    message:
      'rows created at one instant must be ordered by id, largest first, across pages of one row'
  },
  {
    name: 'list.order-ties',
    at: { call: 2, kind: 'field:items:dup' },
    message:
      'rows created at one instant must be ordered by id, largest first, across pages of one row'
  },
  {
    name: 'list.order-ties',
    at: { call: 2, kind: 'field:nextCursor:null' },
    message:
      'rows created at one instant must be ordered by id, largest first, across pages of one row'
  },
  {
    name: 'list.order-ties',
    at: { call: 2, kind: 'field:nextCursor:text' },
    message:
      'rows created at one instant must be ordered by id, largest first, across pages of one row'
  },
  {
    name: 'list.order-ties',
    at: { call: 3, kind: 'field:items:text' },
    message:
      'rows created at one instant must be ordered by id, largest first, across pages of one row'
  },
  {
    name: 'list.order-ties',
    at: { call: 3, kind: 'field:items:empty' },
    message:
      'rows created at one instant must be ordered by id, largest first, across pages of one row'
  },
  {
    name: 'list.order-ties',
    at: { call: 3, kind: 'field:items:dup' },
    message:
      'rows created at one instant must be ordered by id, largest first, across pages of one row'
  },
  {
    name: 'list.order-ties',
    at: { call: 3, kind: 'field:nextCursor:text' },
    message:
      'rows created at one instant must be ordered by id, largest first, across pages of one row'
  },
  {
    name: 'list.order-ties.distinct-ids',
    at: { call: 2, kind: 'field:items:text' },
    message:
      'two distinct ids that look alike must each come back exactly once, never merged as a tie'
  },
  {
    name: 'list.order-ties.distinct-ids',
    at: { call: 2, kind: 'field:items:empty' },
    message:
      'two distinct ids that look alike must each come back exactly once, never merged as a tie'
  },
  {
    name: 'list.order-ties.distinct-ids',
    at: { call: 2, kind: 'field:items:dup' },
    message:
      'two distinct ids that look alike must each come back exactly once, never merged as a tie'
  },
  {
    name: 'list.order-ties.distinct-ids',
    at: { call: 2, kind: 'field:nextCursor:null' },
    message:
      'two distinct ids that look alike must each come back exactly once, never merged as a tie'
  },
  {
    name: 'list.order-ties.distinct-ids',
    at: { call: 2, kind: 'field:nextCursor:text' },
    message:
      'two distinct ids that look alike must each come back exactly once, never merged as a tie'
  },
  {
    name: 'list.order-ties.distinct-ids',
    at: { call: 3, kind: 'field:items:text' },
    message:
      'two distinct ids that look alike must each come back exactly once, never merged as a tie'
  },
  {
    name: 'list.order-ties.distinct-ids',
    at: { call: 3, kind: 'field:items:empty' },
    message:
      'two distinct ids that look alike must each come back exactly once, never merged as a tie'
  },
  {
    name: 'list.order-ties.distinct-ids',
    at: { call: 3, kind: 'field:items:dup' },
    message:
      'two distinct ids that look alike must each come back exactly once, never merged as a tie'
  },
  {
    name: 'list.order-ties.distinct-ids',
    at: { call: 3, kind: 'field:nextCursor:text' },
    message:
      'two distinct ids that look alike must each come back exactly once, never merged as a tie'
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
  }
]
