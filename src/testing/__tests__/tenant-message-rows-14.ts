/**
 * @fileoverview Part 14 of 14 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 14 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows14: readonly TenantMessageRow[] = [
  {
    name: 'state.own-copy',
    at: { call: 1, kind: 'null' },
    message:
      'the stored row after the row create returned was changed must return the stored tenant, and it returned null'
  },
  {
    name: 'state.own-copy',
    at: { call: 1, kind: 'field:createdAt:null' },
    message:
      'the stored row after the row create returned was changed must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.own-copy',
    at: { call: 2, kind: 'text' },
    message: "update answered 'perturbed' for the stored version"
  },
  {
    name: 'state.own-copy',
    at: { call: 2, kind: 'field:id:null' },
    message: 'findById must return the stored tenant, and it returned null'
  },
  {
    name: 'state.own-copy',
    at: { call: 2, kind: 'field:hostLabel:null' },
    message: 'findById must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.own-copy',
    at: { call: 2, kind: 'field:domains:empty' },
    message: 'findById must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.own-copy',
    at: { call: 2, kind: 'field:displayName:text' },
    message:
      'findById must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.own-copy',
    at: { call: 2, kind: 'field:status:null' },
    message: 'findById must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.own-copy',
    at: { call: 2, kind: 'field:suspendedAt:null' },
    message:
      'findById must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.own-copy',
    at: { call: 2, kind: 'field:deletionScheduledFor:null' },
    message:
      'findById must return every field and the version as stored, but differs in deletionScheduledFor'
  },
  {
    name: 'state.own-copy',
    at: { call: 2, kind: 'field:metadata:text' },
    message: 'findById must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.own-copy',
    at: { call: 2, kind: 'field:version:null' },
    message: 'findById must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.own-copy',
    at: { call: 15, kind: 'field:id:null' },
    message: 'findById must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.own-copy',
    at: { call: 15, kind: 'field:createdAt:null' },
    message: 'findById must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.own-copy',
    at: { call: 16, kind: 'null' },
    message: 'findByHostLabel must return the stored tenant, and it returned null'
  },
  {
    name: 'state.own-copy',
    at: { call: 16, kind: 'field:id:null' },
    message: 'findByHostLabel must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.own-copy',
    at: { call: 16, kind: 'field:hostLabel:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.own-copy',
    at: { call: 16, kind: 'field:domains:text' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.own-copy',
    at: { call: 16, kind: 'field:displayName:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.own-copy',
    at: { call: 16, kind: 'field:status:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.own-copy',
    at: { call: 16, kind: 'field:createdAt:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.own-copy',
    at: { call: 16, kind: 'field:suspendedAt:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.own-copy',
    at: { call: 16, kind: 'field:deletionScheduledFor:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in deletionScheduledFor'
  },
  {
    name: 'state.own-copy',
    at: { call: 16, kind: 'field:metadata:text' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.own-copy',
    at: { call: 16, kind: 'field:version:null' },
    message:
      'findByHostLabel must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.own-copy',
    at: { call: 17, kind: 'null' },
    message: 'findByDomain must return the stored tenant, and it returned null'
  },
  {
    name: 'state.own-copy',
    at: { call: 17, kind: 'field:id:null' },
    message: 'findByDomain must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.own-copy',
    at: { call: 17, kind: 'field:hostLabel:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in hostLabel'
  },
  {
    name: 'state.own-copy',
    at: { call: 17, kind: 'field:domains:text' },
    message:
      'findByDomain must return every field and the version as stored, but differs in domains'
  },
  {
    name: 'state.own-copy',
    at: { call: 17, kind: 'field:displayName:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in displayName'
  },
  {
    name: 'state.own-copy',
    at: { call: 17, kind: 'field:status:null' },
    message: 'findByDomain must return every field and the version as stored, but differs in status'
  },
  {
    name: 'state.own-copy',
    at: { call: 17, kind: 'field:createdAt:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in createdAt'
  },
  {
    name: 'state.own-copy',
    at: { call: 17, kind: 'field:suspendedAt:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in suspendedAt'
  },
  {
    name: 'state.own-copy',
    at: { call: 17, kind: 'field:deletionScheduledFor:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in deletionScheduledFor'
  },
  {
    name: 'state.own-copy',
    at: { call: 17, kind: 'field:metadata:text' },
    message:
      'findByDomain must return every field and the version as stored, but differs in metadata'
  },
  {
    name: 'state.own-copy',
    at: { call: 17, kind: 'field:version:null' },
    message:
      'findByDomain must return every field and the version as stored, but differs in version'
  },
  {
    name: 'state.own-copy',
    at: { call: 19, kind: 'field:items:text' },
    message: 'list must return a stored tenant exactly once'
  }
]
