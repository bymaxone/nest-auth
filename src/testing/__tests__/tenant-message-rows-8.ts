/**
 * @fileoverview Part 8 of 14 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 8 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows8: readonly TenantMessageRow[] = [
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
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 5, kind: 'field:nextCursor:text' },
    message: 'a search ending in "_" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 6, kind: 'field:items:text' },
    message: 'a search ending in "\\\\" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 6, kind: 'field:items:empty' },
    message: 'a search ending in "\\\\" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 6, kind: 'field:items:dup' },
    message: 'a search ending in "\\\\" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 6, kind: 'field:nextCursor:text' },
    message: 'a search ending in "\\\\" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 7, kind: 'field:items:text' },
    message: 'a search ending in "a" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 7, kind: 'field:items:empty' },
    message: 'a search ending in "a" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 7, kind: 'field:items:dup' },
    message: 'a search ending in "a" must match only a name that has it there'
  },
  {
    name: 'list.filter.search-literal',
    at: { call: 7, kind: 'field:nextCursor:text' },
    message: 'a search ending in "a" must match only a name that has it there'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 0, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 0, kind: 'field:id:null' },
    message:
      'the row stored with the largest legal values must hold every field as given, but differs in id'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 0, kind: 'field:id:text' },
    message:
      'the row stored with the largest legal values must hold every field as given, but differs in id'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 0, kind: 'field:hostLabel:null' },
    message:
      'the row stored with the largest legal values must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 0, kind: 'field:hostLabel:text' },
    message:
      'the row stored with the largest legal values must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 0, kind: 'field:domains:text' },
    message:
      'the row stored with the largest legal values must hold every field as given, but differs in domains'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 0, kind: 'field:domains:empty' },
    message:
      'the row stored with the largest legal values must hold every field as given, but differs in domains'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 0, kind: 'field:domains:dup' },
    message:
      'the row stored with the largest legal values must hold every field as given, but differs in domains'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 0, kind: 'field:displayName:null' },
    message:
      'the row stored with the largest legal values must hold every field as given, but differs in displayName'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 0, kind: 'field:displayName:text' },
    message:
      'the row stored with the largest legal values must hold every field as given, but differs in displayName'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 0, kind: 'field:status:null' },
    message:
      'the row stored with the largest legal values must hold every field as given, but differs in status'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 0, kind: 'field:status:text' },
    message:
      'the row stored with the largest legal values must hold every field as given, but differs in status'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 0, kind: 'field:createdAt:null' },
    message:
      'the row stored with the largest legal values must hold every field as given, but differs in createdAt'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 0, kind: 'field:metadata:text' },
    message:
      'the row stored with the largest legal values must hold every field as given, but differs in metadata'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 1, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 1, kind: 'field:id:null' },
    message: 'the stored largest row must hold every field as given, but differs in id'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 1, kind: 'field:id:text' },
    message: 'the stored largest row must hold every field as given, but differs in id'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 1, kind: 'field:hostLabel:null' },
    message: 'the stored largest row must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 1, kind: 'field:hostLabel:text' },
    message: 'the stored largest row must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 1, kind: 'field:domains:text' },
    message: 'the stored largest row must hold every field as given, but differs in domains'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 1, kind: 'field:domains:empty' },
    message: 'the stored largest row must hold every field as given, but differs in domains'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 1, kind: 'field:domains:dup' },
    message: 'the stored largest row must hold every field as given, but differs in domains'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 1, kind: 'field:displayName:null' },
    message: 'the stored largest row must hold every field as given, but differs in displayName'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 1, kind: 'field:displayName:text' },
    message: 'the stored largest row must hold every field as given, but differs in displayName'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 1, kind: 'field:status:null' },
    message: 'the stored largest row must hold every field as given, but differs in status'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 1, kind: 'field:status:text' },
    message: 'the stored largest row must hold every field as given, but differs in status'
  }
]
