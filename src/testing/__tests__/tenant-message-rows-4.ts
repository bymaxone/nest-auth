/**
 * @fileoverview Part 4 of 5 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 4 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows4: readonly TenantMessageRow[] = [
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
  },
  {
    name: 'list.paging',
    at: { call: 2, kind: 'field:id:text' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 3, kind: 'text' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 3, kind: 'field:id:null' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 3, kind: 'field:id:text' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 4, kind: 'text' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 4, kind: 'field:id:null' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 4, kind: 'field:id:text' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 5, kind: 'field:items:text' },
    message: 'a page must not exceed the limit'
  },
  {
    name: 'list.paging',
    at: { call: 5, kind: 'field:items:empty' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 5, kind: 'field:items:dup' },
    message: 'a page must not exceed the limit'
  },
  {
    name: 'list.paging',
    at: { call: 5, kind: 'field:nextCursor:null' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 5, kind: 'field:nextCursor:text' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 6, kind: 'field:items:text' },
    message: 'a page must not exceed the limit'
  },
  {
    name: 'list.paging',
    at: { call: 6, kind: 'field:items:empty' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 6, kind: 'field:items:dup' },
    message: 'a page must not exceed the limit'
  },
  {
    name: 'list.paging',
    at: { call: 6, kind: 'field:nextCursor:null' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 6, kind: 'field:nextCursor:text' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 7, kind: 'field:items:text' },
    message: 'a page must not exceed the limit'
  },
  {
    name: 'list.paging',
    at: { call: 7, kind: 'field:items:empty' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 7, kind: 'field:items:dup' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.paging',
    at: { call: 7, kind: 'field:nextCursor:text' },
    message: 'paging must return every row once'
  },
  {
    name: 'list.malformed-cursor',
    at: { call: 1, kind: 'text' },
    message: 'a malformed cursor must restart from the first page, with the filters still applied'
  },
  {
    name: 'list.malformed-cursor',
    at: { call: 1, kind: 'field:id:null' },
    message: 'a malformed cursor must restart from the first page, with the filters still applied'
  },
  {
    name: 'list.malformed-cursor',
    at: { call: 1, kind: 'field:id:text' },
    message: 'a malformed cursor must restart from the first page, with the filters still applied'
  },
  {
    name: 'list.malformed-cursor',
    at: { call: 2, kind: 'field:items:empty' },
    message: 'a malformed cursor must restart from the first page, with the filters still applied'
  },
  {
    name: 'list.malformed-cursor',
    at: { call: 2, kind: 'field:items:dup' },
    message: 'a malformed cursor must restart from the first page, with the filters still applied'
  },
  {
    name: 'list.last-page-has-no-cursor',
    at: { call: 2, kind: 'field:items:text' },
    message: 'a page that holds the last row must have no cursor'
  },
  {
    name: 'list.last-page-has-no-cursor',
    at: { call: 2, kind: 'field:items:empty' },
    message: 'a page that holds the last row must have no cursor'
  },
  {
    name: 'list.last-page-has-no-cursor',
    at: { call: 2, kind: 'field:items:dup' },
    message: 'a page that holds the last row must have no cursor'
  },
  {
    name: 'list.last-page-has-no-cursor',
    at: { call: 2, kind: 'field:nextCursor:text' },
    message: 'a page that holds the last row must have no cursor'
  },
  {
    name: 'list.filter.status',
    at: { call: 1, kind: 'text' },
    message: 'the status filter must keep only that status'
  },
  {
    name: 'list.filter.status',
    at: { call: 1, kind: 'field:id:null' },
    message: 'the status filter must keep only that status'
  },
  {
    name: 'list.filter.status',
    at: { call: 1, kind: 'field:id:text' },
    message: 'the status filter must keep only that status'
  },
  {
    name: 'list.filter.status',
    at: { call: 3, kind: 'field:items:text' },
    message: 'the status filter must keep only that status'
  },
  {
    name: 'list.filter.status',
    at: { call: 3, kind: 'field:items:empty' },
    message: 'the status filter must keep only that status'
  },
  {
    name: 'list.filter.status',
    at: { call: 3, kind: 'field:items:dup' },
    message: 'the status filter must keep only that status'
  },
  {
    name: 'list.filter.status',
    at: { call: 3, kind: 'field:nextCursor:text' },
    message: 'the status filter must keep only that status'
  },
  {
    name: 'list.filter.status',
    at: { call: 4, kind: 'text' },
    message: 'the status filter must drop the other statuses'
  },
  {
    name: 'list.filter.status',
    at: { call: 4, kind: 'field:items:null' },
    message: 'the status filter must drop the other statuses'
  },
  {
    name: 'list.filter.status',
    at: { call: 4, kind: 'field:items:text' },
    message: 'the status filter must drop the other statuses'
  },
  {
    name: 'list.filter.status',
    at: { call: 4, kind: 'field:items:empty' },
    message: 'the status filter must drop the other statuses'
  },
  {
    name: 'list.filter.status',
    at: { call: 4, kind: 'field:items:dup' },
    message: 'the status filter must drop the other statuses'
  },
  {
    name: 'list.filter.status',
    at: { call: 4, kind: 'field:nextCursor:text' },
    message: 'the status filter must drop the other statuses'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 1, kind: 'text' },
    message: 'the status filter must apply to every page, not only the first'
  }
]
