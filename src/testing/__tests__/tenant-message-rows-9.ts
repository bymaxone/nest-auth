/**
 * @fileoverview Part 9 of 11 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 9 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows9: readonly TenantMessageRow[] = [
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
  },
  {
    name: 'list.filter.search-display-name',
    at: { call: 1, kind: 'field:nextCursor:text' },
    message: 'search must match a tenant with no label by its name'
  },
  {
    name: 'list.filter.search-display-name',
    at: { call: 2, kind: 'text' },
    message: 'search must match a tenant that has a label by its name when the label does not match'
  },
  {
    name: 'list.filter.search-display-name',
    at: { call: 2, kind: 'field:id:null' },
    message: 'search must match a tenant that has a label by its name when the label does not match'
  },
  {
    name: 'list.filter.search-display-name',
    at: { call: 2, kind: 'field:id:text' },
    message: 'search must match a tenant that has a label by its name when the label does not match'
  },
  {
    name: 'list.filter.search-display-name',
    at: { call: 2, kind: 'field:hostLabel:null' },
    message: 'search must match a tenant that has a label by its name when the label does not match'
  },
  {
    name: 'list.filter.search-display-name',
    at: { call: 3, kind: 'field:items:text' },
    message: 'search must match a tenant that has a label by its name when the label does not match'
  },
  {
    name: 'list.filter.search-display-name',
    at: { call: 3, kind: 'field:items:empty' },
    message: 'search must match a tenant that has a label by its name when the label does not match'
  },
  {
    name: 'list.filter.search-display-name',
    at: { call: 3, kind: 'field:items:dup' },
    message: 'search must match a tenant that has a label by its name when the label does not match'
  },
  {
    name: 'list.filter.search-display-name',
    at: { call: 3, kind: 'field:nextCursor:text' },
    message: 'search must match a tenant that has a label by its name when the label does not match'
  },
  {
    name: 'list.filter.search-display-name-case',
    at: { call: 0, kind: 'text' },
    message: 'a lower-case search must match a name written in upper case'
  },
  {
    name: 'list.filter.search-display-name-case',
    at: { call: 0, kind: 'field:id:null' },
    message: 'a lower-case search must match a name written in upper case'
  },
  {
    name: 'list.filter.search-display-name-case',
    at: { call: 0, kind: 'field:id:text' },
    message: 'a lower-case search must match a name written in upper case'
  },
  {
    name: 'list.filter.search-display-name-case',
    at: { call: 1, kind: 'field:items:text' },
    message: 'a lower-case search must match a name written in upper case'
  },
  {
    name: 'list.filter.search-display-name-case',
    at: { call: 1, kind: 'field:items:empty' },
    message: 'a lower-case search must match a name written in upper case'
  },
  {
    name: 'list.filter.search-display-name-case',
    at: { call: 1, kind: 'field:items:dup' },
    message: 'a lower-case search must match a name written in upper case'
  },
  {
    name: 'list.filter.search-display-name-case',
    at: { call: 1, kind: 'field:nextCursor:text' },
    message: 'a lower-case search must match a name written in upper case'
  },
  {
    name: 'list.filter.search-display-name-case',
    at: { call: 2, kind: 'text' },
    message: 'an upper-case search must match a name written in lower case'
  },
  {
    name: 'list.filter.search-display-name-case',
    at: { call: 2, kind: 'field:id:null' },
    message: 'an upper-case search must match a name written in lower case'
  },
  {
    name: 'list.filter.search-display-name-case',
    at: { call: 2, kind: 'field:id:text' },
    message: 'an upper-case search must match a name written in lower case'
  },
  {
    name: 'list.filter.search-display-name-case',
    at: { call: 3, kind: 'field:items:text' },
    message: 'an upper-case search must match a name written in lower case'
  },
  {
    name: 'list.filter.search-display-name-case',
    at: { call: 3, kind: 'field:items:empty' },
    message: 'an upper-case search must match a name written in lower case'
  },
  {
    name: 'list.filter.search-display-name-case',
    at: { call: 3, kind: 'field:items:dup' },
    message: 'an upper-case search must match a name written in lower case'
  },
  {
    name: 'list.filter.search-display-name-case',
    at: { call: 3, kind: 'field:nextCursor:text' },
    message: 'an upper-case search must match a name written in lower case'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 0, kind: 'text' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 0, kind: 'field:id:null' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 0, kind: 'field:id:text' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 2, kind: 'text' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 2, kind: 'field:id:null' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 2, kind: 'field:id:text' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 4, kind: 'text' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 4, kind: 'field:id:null' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 4, kind: 'field:id:text' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 6, kind: 'field:items:text' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 6, kind: 'field:items:empty' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 6, kind: 'field:items:dup' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 6, kind: 'field:nextCursor:null' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 6, kind: 'field:nextCursor:text' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 7, kind: 'field:items:text' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 7, kind: 'field:items:empty' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 7, kind: 'field:items:dup' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 7, kind: 'field:nextCursor:null' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 7, kind: 'field:nextCursor:text' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 8, kind: 'field:items:text' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 8, kind: 'field:items:empty' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 8, kind: 'field:items:dup' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-pages',
    at: { call: 8, kind: 'field:nextCursor:text' },
    message: 'the search filter must apply to every page, not only the first'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 0, kind: 'text' },
    message: 'a search ending in "%" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 0, kind: 'field:id:null' },
    message: 'a search ending in "%" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 0, kind: 'field:id:text' },
    message: 'a search ending in "%" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 1, kind: 'text' },
    message: 'a search ending in "_" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 1, kind: 'field:id:null' },
    message: 'a search ending in "_" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 1, kind: 'field:id:text' },
    message: 'a search ending in "_" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 2, kind: 'text' },
    message: 'a search ending in "\\\\" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 2, kind: 'field:id:null' },
    message: 'a search ending in "\\\\" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 2, kind: 'field:id:text' },
    message: 'a search ending in "\\\\" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 3, kind: 'text' },
    message: 'a search ending in "a" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 3, kind: 'field:id:null' },
    message: 'a search ending in "a" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 3, kind: 'field:id:text' },
    message: 'a search ending in "a" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 4, kind: 'field:items:text' },
    message: 'a search ending in "%" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 4, kind: 'field:items:empty' },
    message: 'a search ending in "%" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 4, kind: 'field:items:dup' },
    message: 'a search ending in "%" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 4, kind: 'field:nextCursor:text' },
    message: 'a search ending in "%" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 5, kind: 'field:items:text' },
    message: 'a search ending in "_" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 5, kind: 'field:items:empty' },
    message: 'a search ending in "_" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 5, kind: 'field:items:dup' },
    message: 'a search ending in "_" must match only a name that has it there'
  }
]
