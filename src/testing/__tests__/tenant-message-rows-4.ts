/**
 * @fileoverview Part 4 of 11 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 4 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows4: readonly TenantMessageRow[] = [
  {
    name: 'write.update.bumps-version',
    at: { call: 2, kind: 'field:version:null' },
    message: 'the stored version must be the one an update of domains returned'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 2, kind: 'field:version:text' },
    message: 'the stored version must be the one an update of domains returned'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 3, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 3, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 3, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 3, kind: 'field:version:null' },
    message: 'an update of metadata must bump the version by exactly 1'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 3, kind: 'field:version:text' },
    message: 'an update of metadata must bump the version by exactly 1'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 4, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 4, kind: 'text' },
    message: 'the stored version must be the one an update of metadata returned'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 4, kind: 'field:version:null' },
    message: 'the stored version must be the one an update of metadata returned'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 4, kind: 'field:version:text' },
    message: 'the stored version must be the one an update of metadata returned'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 5, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 5, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 5, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 5, kind: 'field:version:null' },
    message: 'an update of displayName must bump the version by exactly 1'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 5, kind: 'field:version:text' },
    message: 'an update of displayName must bump the version by exactly 1'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 6, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 6, kind: 'text' },
    message: 'the stored version must be the one an update of displayName returned'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 6, kind: 'field:version:null' },
    message: 'the stored version must be the one an update of displayName returned'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 6, kind: 'field:version:text' },
    message: 'the stored version must be the one an update of displayName returned'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 7, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 7, kind: 'field:id:null' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 7, kind: 'field:id:text' },
    message: "update answered 'not_found' for the stored version"
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 7, kind: 'field:version:null' },
    message: 'an update of hostLabel must bump the version by exactly 1'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 7, kind: 'field:version:text' },
    message: 'an update of hostLabel must bump the version by exactly 1'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 8, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 8, kind: 'text' },
    message: 'the stored version must be the one an update of hostLabel returned'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 8, kind: 'field:version:null' },
    message: 'the stored version must be the one an update of hostLabel returned'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 8, kind: 'field:version:text' },
    message: 'the stored version must be the one an update of hostLabel returned'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 9, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 9, kind: 'field:version:null' },
    message: 'an update of status+suspendedAt must bump the version by exactly 1'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 9, kind: 'field:version:text' },
    message: 'an update of status+suspendedAt must bump the version by exactly 1'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 10, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 10, kind: 'text' },
    message: 'the stored version must be the one an update of status+suspendedAt returned'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 10, kind: 'field:version:null' },
    message: 'the stored version must be the one an update of status+suspendedAt returned'
  },
  {
    name: 'write.update.bumps-version',
    at: { call: 10, kind: 'field:version:text' },
    message: 'the stored version must be the one an update of status+suspendedAt returned'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 0, kind: 'text' },
    message: "update answered 'not_found' for the stored version"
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
    at: { call: 0, kind: 'field:hostLabel:null' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 0, kind: 'field:hostLabel:text' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 0, kind: 'field:domains:text' },
    message: 'a domain a patch replaced must be free for another tenant'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 0, kind: 'field:displayName:null' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 0, kind: 'field:displayName:text' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 0, kind: 'field:status:null' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 0, kind: 'field:status:text' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 0, kind: 'field:createdAt:null' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in createdAt'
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
    at: { call: 1, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'field:id:null' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'field:id:text' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'field:hostLabel:null' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'field:hostLabel:text' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'field:domains:text' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'field:domains:empty' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'field:domains:dup' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'field:displayName:null' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'field:displayName:text' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'field:status:null' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'field:status:text' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'field:createdAt:null' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 1, kind: 'field:metadata:text' },
    message:
      'a row an update returns, from a patch that replaces the lists, must hold every field as given, but differs in metadata'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 2, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 2, kind: 'field:id:null' },
    message:
      'a row an update stores, from a patch that replaces the lists, must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 2, kind: 'field:id:text' },
    message:
      'a row an update stores, from a patch that replaces the lists, must hold every field as given, but differs in id'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 2, kind: 'field:hostLabel:null' },
    message:
      'a row an update stores, from a patch that replaces the lists, must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 2, kind: 'field:hostLabel:text' },
    message:
      'a row an update stores, from a patch that replaces the lists, must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 2, kind: 'field:domains:text' },
    message:
      'a row an update stores, from a patch that replaces the lists, must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 2, kind: 'field:domains:empty' },
    message:
      'a row an update stores, from a patch that replaces the lists, must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 2, kind: 'field:domains:dup' },
    message:
      'a row an update stores, from a patch that replaces the lists, must hold every field as given, but differs in domains'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 2, kind: 'field:displayName:null' },
    message:
      'a row an update stores, from a patch that replaces the lists, must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 2, kind: 'field:displayName:text' },
    message:
      'a row an update stores, from a patch that replaces the lists, must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 2, kind: 'field:status:null' },
    message:
      'a row an update stores, from a patch that replaces the lists, must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 2, kind: 'field:status:text' },
    message:
      'a row an update stores, from a patch that replaces the lists, must hold every field as given, but differs in status'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 2, kind: 'field:createdAt:null' },
    message:
      'a row an update stores, from a patch that replaces the lists, must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 2, kind: 'field:metadata:text' },
    message:
      'a row an update stores, from a patch that replaces the lists, must hold every field as given, but differs in metadata'
  },
  {
    name: 'write.update.replaces-lists',
    at: { call: 3, kind: 'text' },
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
  }
]
