/**
 * @fileoverview Part 9 of 14 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 9 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows9: readonly TenantMessageRow[] = [
  {
    name: 'limits.hold-largest-values',
    at: { call: 1, kind: 'field:createdAt:null' },
    message: 'the stored largest row must hold every field as given, but differs in createdAt'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 1, kind: 'field:metadata:text' },
    message: 'the stored largest row must hold every field as given, but differs in metadata'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 2, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 2, kind: 'text' },
    message: 'a label of 63 characters must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 2, kind: 'field:id:null' },
    message: 'a label of 63 characters must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 2, kind: 'field:id:text' },
    message: 'a label of 63 characters must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 3, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 3, kind: 'text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 3, kind: 'field:id:null' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 3, kind: 'field:id:text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 4, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 4, kind: 'text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 4, kind: 'field:id:null' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 4, kind: 'field:id:text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 5, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 5, kind: 'text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 5, kind: 'field:id:null' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 5, kind: 'field:id:text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 6, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 6, kind: 'text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 6, kind: 'field:id:null' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 6, kind: 'field:id:text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 7, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 7, kind: 'text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 7, kind: 'field:id:null' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 7, kind: 'field:id:text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 8, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 8, kind: 'text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 8, kind: 'field:id:null' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 8, kind: 'field:id:text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 9, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 9, kind: 'text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 9, kind: 'field:id:null' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 9, kind: 'field:id:text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 10, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 10, kind: 'text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 10, kind: 'field:id:null' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 10, kind: 'field:id:text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 11, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 11, kind: 'text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 11, kind: 'field:id:null' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 11, kind: 'field:id:text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 12, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 12, kind: 'text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 12, kind: 'field:id:null' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.hold-largest-values',
    at: { call: 12, kind: 'field:id:text' },
    message: 'each of the 10 domains must find its tenant'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 0, kind: 'text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 0, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 0, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 0, kind: 'field:status:null' },
    message:
      'the row an update returns with the largest legal values must hold every field as given, but differs in status'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 0, kind: 'field:status:text' },
    message:
      'the row an update returns with the largest legal values must hold every field as given, but differs in status'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 0, kind: 'field:createdAt:null' },
    message:
      'the row an update returns with the largest legal values must hold every field as given, but differs in createdAt'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 0, kind: 'field:version:null' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 0, kind: 'field:version:text' },
    message: "update answered 'stale' for the stored version"
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 1, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 1, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 1, kind: 'field:id:null' },
    message:
      'the row an update returns with the largest legal values must hold every field as given, but differs in id'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 1, kind: 'field:id:text' },
    message:
      'the row an update returns with the largest legal values must hold every field as given, but differs in id'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 1, kind: 'field:hostLabel:null' },
    message:
      'the row an update returns with the largest legal values must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 1, kind: 'field:hostLabel:text' },
    message:
      'the row an update returns with the largest legal values must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 1, kind: 'field:domains:text' },
    message:
      'the row an update returns with the largest legal values must hold every field as given, but differs in domains'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 1, kind: 'field:domains:empty' },
    message:
      'the row an update returns with the largest legal values must hold every field as given, but differs in domains'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 1, kind: 'field:domains:dup' },
    message:
      'the row an update returns with the largest legal values must hold every field as given, but differs in domains'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 1, kind: 'field:displayName:null' },
    message:
      'the row an update returns with the largest legal values must hold every field as given, but differs in displayName'
  },
  {
    name: 'limits.update-to-largest-values',
    at: { call: 1, kind: 'field:displayName:text' },
    message:
      'the row an update returns with the largest legal values must hold every field as given, but differs in displayName'
  },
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
  },
  {
    name: 'read.near-miss.id',
    at: { call: 1, kind: 'text' },
    message:
      'findById must answer null for an id with a trailing space, which is not a stored value'
  },
  {
    name: 'read.near-miss.id',
    at: { call: 2, kind: 'text' },
    message: 'findById must answer null for an id with a leading space, which is not a stored value'
  }
]
