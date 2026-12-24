/**
 * @fileoverview Part 11 of 11 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 11 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows11: readonly TenantMessageRow[] = [
  {
    name: 'limits.update-to-largest-values',
    at: { call: 1, kind: 'field:status:null' },
    message:
      'the row an update returns with the largest legal values must hold every field as given, but differs in status'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 1, kind: 'field:status:text' },
    message:
      'the row an update returns with the largest legal values must hold every field as given, but differs in status'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 1, kind: 'field:createdAt:null' },
    message:
      'the row an update returns with the largest legal values must hold every field as given, but differs in createdAt'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 1, kind: 'field:metadata:text' },
    message:
      'the row an update returns with the largest legal values must hold every field as given, but differs in metadata'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 2, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 2, kind: 'field:id:null' },
    message:
      'the row an update stores with the largest legal values must hold every field as given, but differs in id'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 2, kind: 'field:id:text' },
    message:
      'the row an update stores with the largest legal values must hold every field as given, but differs in id'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 2, kind: 'field:hostLabel:null' },
    message:
      'the row an update stores with the largest legal values must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 2, kind: 'field:hostLabel:text' },
    message:
      'the row an update stores with the largest legal values must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 2, kind: 'field:domains:text' },
    message:
      'the row an update stores with the largest legal values must hold every field as given, but differs in domains'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 2, kind: 'field:domains:empty' },
    message:
      'the row an update stores with the largest legal values must hold every field as given, but differs in domains'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 2, kind: 'field:domains:dup' },
    message:
      'the row an update stores with the largest legal values must hold every field as given, but differs in domains'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 2, kind: 'field:displayName:null' },
    message:
      'the row an update stores with the largest legal values must hold every field as given, but differs in displayName'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 2, kind: 'field:displayName:text' },
    message:
      'the row an update stores with the largest legal values must hold every field as given, but differs in displayName'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 2, kind: 'field:status:null' },
    message:
      'the row an update stores with the largest legal values must hold every field as given, but differs in status'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 2, kind: 'field:status:text' },
    message:
      'the row an update stores with the largest legal values must hold every field as given, but differs in status'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 2, kind: 'field:createdAt:null' },
    message:
      'the row an update stores with the largest legal values must hold every field as given, but differs in createdAt'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 2, kind: 'field:metadata:text' },
    message:
      'the row an update stores with the largest legal values must hold every field as given, but differs in metadata'
  },
  {
    name: 'limits.search-longest',
    at: { call: 0, kind: 'text' },
    message: 'a search of 63 characters must match by all 63, not by a shorter prefix'
  },
  {
    name: 'limits.search-longest',
    at: { call: 0, kind: 'field:id:null' },
    message: 'a search of 63 characters must match by all 63, not by a shorter prefix'
  },
  {
    name: 'limits.search-longest',
    at: { call: 0, kind: 'field:id:text' },
    message: 'a search of 63 characters must match by all 63, not by a shorter prefix'
  },
  {
    name: 'limits.search-longest',
    at: { call: 2, kind: 'text' },
    message: 'a search of 63 characters must match by all 63, not by a shorter prefix'
  },
  {
    name: 'limits.search-longest',
    at: { call: 2, kind: 'field:items:null' },
    message: 'a search of 63 characters must match by all 63, not by a shorter prefix'
  },
  {
    name: 'limits.search-longest',
    at: { call: 2, kind: 'field:items:text' },
    message: 'a search of 63 characters must match by all 63, not by a shorter prefix'
  },
  {
    name: 'limits.search-longest',
    at: { call: 2, kind: 'field:items:empty' },
    message: 'a search of 63 characters must match by all 63, not by a shorter prefix'
  },
  {
    name: 'limits.search-longest',
    at: { call: 2, kind: 'field:items:dup' },
    message: 'a search of 63 characters must match by all 63, not by a shorter prefix'
  },
  {
    name: 'limits.search-longest',
    at: { call: 2, kind: 'field:nextCursor:text' },
    message: 'a search of 63 characters must match by all 63, not by a shorter prefix'
  },
  {
    name: 'limits.search-longest',
    at: { call: 3, kind: 'text' },
    message: 'a search as long as a label of 63 characters must find it'
  },
  {
    name: 'limits.search-longest',
    at: { call: 3, kind: 'field:items:null' },
    message: 'a search as long as a label of 63 characters must find it'
  },
  {
    name: 'limits.search-longest',
    at: { call: 3, kind: 'field:items:text' },
    message: 'a search as long as a label of 63 characters must find it'
  },
  {
    name: 'limits.search-longest',
    at: { call: 3, kind: 'field:items:empty' },
    message: 'a search as long as a label of 63 characters must find it'
  },
  {
    name: 'limits.search-longest',
    at: { call: 3, kind: 'field:items:dup' },
    message: 'a search as long as a label of 63 characters must find it'
  },
  {
    name: 'limits.search-longest',
    at: { call: 3, kind: 'field:nextCursor:text' },
    message: 'a search as long as a label of 63 characters must find it'
  }
]
