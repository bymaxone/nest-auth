/**
 * @fileoverview Part 4 of 4 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

export const tenantMessageRows4: readonly TenantMessageRow[] = [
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
    at: { call: 0, kind: 'text' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'list.malformed-cursor',
    at: { call: 0, kind: 'field:id:null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'list.malformed-cursor',
    at: { call: 0, kind: 'field:id:text' },
    message: 'a stored tenant was expected, and the lookup returned null'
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
    at: { call: 2, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'list.malformed-cursor',
    at: { call: 2, kind: 'text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'list.malformed-cursor',
    at: { call: 2, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'list.malformed-cursor',
    at: { call: 2, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'list.malformed-cursor',
    at: { call: 2, kind: 'field:version:null' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'list.malformed-cursor',
    at: { call: 2, kind: 'field:version:text' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'list.malformed-cursor',
    at: { call: 3, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'list.malformed-cursor',
    at: { call: 4, kind: 'field:items:empty' },
    message: 'a malformed cursor must restart from the first page, with the filters still applied'
  },
  {
    name: 'list.malformed-cursor',
    at: { call: 4, kind: 'field:items:dup' },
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
    message: 'the stored tenant must be found'
  },
  {
    name: 'list.filter.status',
    at: { call: 1, kind: 'field:id:null' },
    message: 'the stored tenant must be found'
  },
  {
    name: 'list.filter.status',
    at: { call: 1, kind: 'field:id:text' },
    message: 'the stored tenant must be found'
  },
  {
    name: 'list.filter.status',
    at: { call: 3, kind: 'null' },
    message: 'the stored tenant must be found'
  },
  {
    name: 'list.filter.status',
    at: { call: 3, kind: 'text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'list.filter.status',
    at: { call: 3, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'list.filter.status',
    at: { call: 3, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'list.filter.status',
    at: { call: 3, kind: 'field:version:null' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'list.filter.status',
    at: { call: 3, kind: 'field:version:text' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'list.filter.status',
    at: { call: 4, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'list.filter.status',
    at: { call: 5, kind: 'field:items:text' },
    message: 'the status filter must keep only that status'
  },
  {
    name: 'list.filter.status',
    at: { call: 5, kind: 'field:items:empty' },
    message: 'the status filter must keep only that status'
  },
  {
    name: 'list.filter.status',
    at: { call: 5, kind: 'field:items:dup' },
    message: 'the status filter must keep only that status'
  },
  {
    name: 'list.filter.status',
    at: { call: 5, kind: 'field:nextCursor:text' },
    message: 'the status filter must keep only that status'
  },
  {
    name: 'list.filter.status',
    at: { call: 6, kind: 'text' },
    message: 'the status filter must drop the other statuses'
  },
  {
    name: 'list.filter.status',
    at: { call: 6, kind: 'field:items:null' },
    message: 'the status filter must drop the other statuses'
  },
  {
    name: 'list.filter.status',
    at: { call: 6, kind: 'field:items:text' },
    message: 'the status filter must drop the other statuses'
  },
  {
    name: 'list.filter.status',
    at: { call: 6, kind: 'field:items:empty' },
    message: 'the status filter must drop the other statuses'
  },
  {
    name: 'list.filter.status',
    at: { call: 6, kind: 'field:items:dup' },
    message: 'the status filter must drop the other statuses'
  },
  {
    name: 'list.filter.status',
    at: { call: 6, kind: 'field:nextCursor:text' },
    message: 'the status filter must drop the other statuses'
  },
  {
    name: 'list.filter.search',
    at: { call: 2, kind: 'text' },
    message: 'search must match a prefix of the label or the name, ignoring case'
  },
  {
    name: 'list.filter.search',
    at: { call: 2, kind: 'field:items:null' },
    message: 'search must match a prefix of the label or the name, ignoring case'
  },
  {
    name: 'list.filter.search',
    at: { call: 2, kind: 'field:items:text' },
    message: 'search must match a prefix of the label or the name, ignoring case'
  },
  {
    name: 'list.filter.search',
    at: { call: 2, kind: 'field:items:empty' },
    message: 'search must match a prefix of the label or the name, ignoring case'
  },
  {
    name: 'list.filter.search',
    at: { call: 2, kind: 'field:items:dup' },
    message: 'search must match a prefix of the label or the name, ignoring case'
  },
  {
    name: 'list.filter.search',
    at: { call: 2, kind: 'field:nextCursor:text' },
    message: 'search must match a prefix of the label or the name, ignoring case'
  },
  {
    name: 'list.filter.search',
    at: { call: 3, kind: 'text' },
    message: 'search must be a prefix, not a substring'
  },
  {
    name: 'list.filter.search',
    at: { call: 3, kind: 'field:items:null' },
    message: 'search must be a prefix, not a substring'
  },
  {
    name: 'list.filter.search',
    at: { call: 3, kind: 'field:items:text' },
    message: 'search must be a prefix, not a substring'
  },
  {
    name: 'list.filter.search-display-name',
    at: { call: 0, kind: 'text' },
    message: 'search must match a tenant with no label by its name'
  },
  {
    name: 'list.filter.search-display-name',
    at: { call: 0, kind: 'field:id:null' },
    message: 'search must match a tenant with no label by its name'
  },
  {
    name: 'list.filter.search-display-name',
    at: { call: 0, kind: 'field:id:text' },
    message: 'search must match a tenant with no label by its name'
  },
  {
    name: 'list.filter.search-display-name',
    at: { call: 1, kind: 'field:items:text' },
    message: 'search must match a tenant with no label by its name'
  },
  {
    name: 'list.filter.search-display-name',
    at: { call: 1, kind: 'field:items:empty' },
    message: 'search must match a tenant with no label by its name'
  },
  {
    name: 'list.filter.search-display-name',
    at: { call: 1, kind: 'field:items:dup' },
    message: 'search must match a tenant with no label by its name'
  },
  {
    name: 'list.filter.search-display-name',
    at: { call: 1, kind: 'field:nextCursor:text' },
    message: 'search must match a tenant with no label by its name'
  },
  {
    name: 'count.by-status',
    at: { call: 0, kind: 'text' },
    message: 'countByStatus must carry a number for every status'
  },
  {
    name: 'count.by-status',
    at: { call: 0, kind: 'field:active:null' },
    message: 'countByStatus must carry a number for every status'
  },
  {
    name: 'count.by-status',
    at: { call: 0, kind: 'field:active:text' },
    message: 'countByStatus must carry a number for every status'
  },
  {
    name: 'count.by-status',
    at: { call: 0, kind: 'field:suspended:null' },
    message: 'countByStatus must carry a number for every status'
  },
  {
    name: 'count.by-status',
    at: { call: 0, kind: 'field:suspended:text' },
    message: 'countByStatus must carry a number for every status'
  },
  {
    name: 'count.by-status',
    at: { call: 0, kind: 'field:pending_deletion:null' },
    message: 'countByStatus must carry a number for every status'
  },
  {
    name: 'count.by-status',
    at: { call: 0, kind: 'field:pending_deletion:text' },
    message: 'countByStatus must carry a number for every status'
  },
  {
    name: 'count.by-status',
    at: { call: 1, kind: 'text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'count.by-status',
    at: { call: 1, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'count.by-status',
    at: { call: 1, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'count.by-status',
    at: { call: 1, kind: 'field:version:null' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'count.by-status',
    at: { call: 1, kind: 'field:version:text' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'count.by-status',
    at: { call: 2, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'count.by-status',
    at: { call: 3, kind: 'text' },
    message: 'a suspended tenant must be counted once, as suspended'
  },
  {
    name: 'count.by-status',
    at: { call: 3, kind: 'field:active:null' },
    message: 'a suspended tenant must be counted once, as suspended'
  },
  {
    name: 'count.by-status',
    at: { call: 3, kind: 'field:active:text' },
    message: 'a suspended tenant must be counted once, as suspended'
  },
  {
    name: 'count.by-status',
    at: { call: 3, kind: 'field:suspended:null' },
    message: 'a suspended tenant must be counted once, as suspended'
  },
  {
    name: 'count.by-status',
    at: { call: 3, kind: 'field:suspended:text' },
    message: 'a suspended tenant must be counted once, as suspended'
  }
]
