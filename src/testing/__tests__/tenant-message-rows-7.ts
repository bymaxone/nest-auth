/**
 * @fileoverview Part 7 of 14 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 7 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows7: readonly TenantMessageRow[] = [
  {
    name: 'list.last-page-has-no-cursor',
    at: { call: 2, kind: 'field:nextCursor:text' },
    message: 'a page that holds the last row must have no cursor'
  },
  {
    name: 'list.no-match',
    at: { call: 2, kind: 'field:items:text' },
    message: 'a search that matches nothing must return no rows and no cursor'
  },
  {
    name: 'list.no-match',
    at: { call: 2, kind: 'field:nextCursor:text' },
    message: 'a search that matches nothing must return no rows and no cursor'
  },
  {
    name: 'list.no-match',
    at: { call: 3, kind: 'field:items:text' },
    message: 'a status that no row of the search holds must return no rows and no cursor'
  },
  {
    name: 'list.no-match',
    at: { call: 3, kind: 'field:nextCursor:text' },
    message: 'a status that no row of the search holds must return no rows and no cursor'
  },
  {
    name: 'list.cursor-keeps-filters',
    at: { call: 1, kind: 'text' },
    message: 'a cursor taken without a status filter must not widen a list that asks for one'
  },
  {
    name: 'list.cursor-keeps-filters',
    at: { call: 1, kind: 'field:id:null' },
    message: 'a cursor taken without a status filter must not widen a list that asks for one'
  },
  {
    name: 'list.cursor-keeps-filters',
    at: { call: 1, kind: 'field:id:text' },
    message: 'a cursor taken without a status filter must not widen a list that asks for one'
  },
  {
    name: 'list.cursor-keeps-filters',
    at: { call: 4, kind: 'text' },
    message: 'a cursor taken without a status filter must not widen a list that asks for one'
  },
  {
    name: 'list.cursor-keeps-filters',
    at: { call: 4, kind: 'field:nextCursor:null' },
    message: 'the arrangement must leave a second page'
  },
  {
    name: 'list.cursor-keeps-filters',
    at: { call: 4, kind: 'field:nextCursor:text' },
    message: 'a cursor taken without a status filter must not widen a list that asks for one'
  },
  {
    name: 'list.cursor-keeps-filters',
    at: { call: 5, kind: 'field:items:empty' },
    message: 'a cursor taken without a status filter must not widen a list that asks for one'
  },
  {
    name: 'list.cursor-keeps-filters',
    at: { call: 5, kind: 'field:items:dup' },
    message: 'a cursor taken without a status filter must not widen a list that asks for one'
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
    at: { call: 0, kind: 'text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 0, kind: 'field:id:null' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 0, kind: 'field:id:text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 1, kind: 'text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 1, kind: 'field:id:null' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 1, kind: 'field:id:text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 2, kind: 'text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 2, kind: 'field:id:null' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 2, kind: 'field:id:text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 3, kind: 'text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 3, kind: 'field:id:null' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 3, kind: 'field:id:text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 4, kind: 'text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 4, kind: 'field:id:null' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 4, kind: 'field:id:text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 5, kind: 'text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 5, kind: 'field:id:null' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 5, kind: 'field:id:text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 6, kind: 'field:items:text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 6, kind: 'field:items:empty' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 6, kind: 'field:items:dup' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 6, kind: 'field:nextCursor:text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 6, kind: 'field:nextCursor:null' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 7, kind: 'field:items:text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 7, kind: 'field:items:empty' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 7, kind: 'field:items:dup' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 7, kind: 'field:nextCursor:text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 7, kind: 'field:nextCursor:null' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 8, kind: 'field:items:text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 8, kind: 'field:items:empty' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 8, kind: 'field:items:dup' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 8, kind: 'field:nextCursor:text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 9, kind: 'field:items:text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 9, kind: 'field:items:empty' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 9, kind: 'field:items:dup' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 9, kind: 'field:nextCursor:text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 9, kind: 'field:nextCursor:null' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 10, kind: 'field:items:text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 10, kind: 'field:items:empty' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 10, kind: 'field:items:dup' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 10, kind: 'field:nextCursor:text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 10, kind: 'field:nextCursor:null' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 11, kind: 'field:items:text' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 11, kind: 'field:items:empty' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 11, kind: 'field:items:dup' },
    message: 'the status filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.status-pages',
    at: { call: 11, kind: 'field:nextCursor:text' },
    message: 'the status filter must apply to every page, not only the first'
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
    at: { call: 2, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'count.by-status',
    at: { call: 2, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'count.by-status',
    at: { call: 2, kind: 'field:version:null' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'count.by-status',
    at: { call: 2, kind: 'field:version:text' },
    message: "update answered 'stale' for the stored version"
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
  },
  {
    name: 'count.by-status',
    at: { call: 3, kind: 'field:pending_deletion:text' },
    message:
      'a tenant scheduled for deletion must leave its previous status and be counted as pending_deletion'
  },
  {
    name: 'count.by-status',
    at: { call: 4, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'count.by-status',
    at: { call: 5, kind: 'text' },
    message:
      'a tenant scheduled for deletion must leave its previous status and be counted as pending_deletion'
  },
  {
    name: 'count.by-status',
    at: { call: 5, kind: 'field:active:null' },
    message:
      'a tenant scheduled for deletion must leave its previous status and be counted as pending_deletion'
  },
  {
    name: 'count.by-status',
    at: { call: 5, kind: 'field:active:text' },
    message:
      'a tenant scheduled for deletion must leave its previous status and be counted as pending_deletion'
  },
  {
    name: 'count.by-status',
    at: { call: 5, kind: 'field:suspended:null' },
    message:
      'a tenant scheduled for deletion must leave its previous status and be counted as pending_deletion'
  },
  {
    name: 'count.by-status',
    at: { call: 5, kind: 'field:suspended:text' },
    message:
      'a tenant scheduled for deletion must leave its previous status and be counted as pending_deletion'
  },
  {
    name: 'count.by-status',
    at: { call: 5, kind: 'field:pending_deletion:null' },
    message:
      'a tenant scheduled for deletion must leave its previous status and be counted as pending_deletion'
  },
  {
    name: 'count.by-status',
    at: { call: 5, kind: 'field:pending_deletion:text' },
    message:
      'a tenant scheduled for deletion must leave its previous status and be counted as pending_deletion'
  },
  {
    name: 'count.by-status.stored',
    at: { call: 0, kind: 'text' },
    message: 'a tenant stored as pending_deletion must be counted once, as pending_deletion'
  },
  {
    name: 'count.by-status.stored',
    at: { call: 0, kind: 'field:active:null' },
    message: 'a tenant stored as pending_deletion must be counted once, as pending_deletion'
  },
  {
    name: 'count.by-status.stored',
    at: { call: 0, kind: 'field:active:text' },
    message: 'a tenant stored as pending_deletion must be counted once, as pending_deletion'
  },
  {
    name: 'count.by-status.stored',
    at: { call: 0, kind: 'field:suspended:null' },
    message: 'a tenant stored as pending_deletion must be counted once, as pending_deletion'
  },
  {
    name: 'count.by-status.stored',
    at: { call: 0, kind: 'field:suspended:text' },
    message: 'a tenant stored as pending_deletion must be counted once, as pending_deletion'
  },
  {
    name: 'count.by-status.stored',
    at: { call: 0, kind: 'field:pending_deletion:text' },
    message: 'a tenant stored as pending_deletion must be counted once, as pending_deletion'
  },
  {
    name: 'count.by-status.stored',
    at: { call: 2, kind: 'text' },
    message: 'a tenant stored as pending_deletion must be counted once, as pending_deletion'
  },
  {
    name: 'count.by-status.stored',
    at: { call: 2, kind: 'field:active:null' },
    message: 'a tenant stored as pending_deletion must be counted once, as pending_deletion'
  },
  {
    name: 'count.by-status.stored',
    at: { call: 2, kind: 'field:active:text' },
    message: 'a tenant stored as pending_deletion must be counted once, as pending_deletion'
  },
  {
    name: 'count.by-status.stored',
    at: { call: 2, kind: 'field:suspended:null' },
    message: 'a tenant stored as pending_deletion must be counted once, as pending_deletion'
  },
  {
    name: 'count.by-status.stored',
    at: { call: 2, kind: 'field:suspended:text' },
    message: 'a tenant stored as pending_deletion must be counted once, as pending_deletion'
  },
  {
    name: 'count.by-status.stored',
    at: { call: 2, kind: 'field:pending_deletion:null' },
    message: 'a tenant stored as pending_deletion must be counted once, as pending_deletion'
  },
  {
    name: 'count.by-status.stored',
    at: { call: 2, kind: 'field:pending_deletion:text' },
    message: 'a tenant stored as pending_deletion must be counted once, as pending_deletion'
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
  }
]
