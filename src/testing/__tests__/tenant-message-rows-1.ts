/**
 * @fileoverview Part 1 of 19 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 1 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows1: readonly TenantMessageRow[] = [
  {
    name: 'read.find-by-id.hit',
    at: { call: 0, kind: 'text' },
    message: 'findById must return a stored tenant'
  },
  {
    name: 'read.find-by-id.hit',
    at: { call: 0, kind: 'field:id:null' },
    message: 'findById must return a stored tenant'
  },
  {
    name: 'read.find-by-id.hit',
    at: { call: 0, kind: 'field:id:text' },
    message: 'findById must return a stored tenant'
  },
  {
    name: 'read.find-by-id.hit',
    at: { call: 0, kind: 'field:displayName:null' },
    message: 'findById must return the stored fields'
  },
  {
    name: 'read.find-by-id.hit',
    at: { call: 0, kind: 'field:displayName:text' },
    message: 'findById must return the stored fields'
  },
  {
    name: 'read.find-by-id.hit',
    at: { call: 1, kind: 'null' },
    message: 'findById must return a stored tenant'
  },
  {
    name: 'read.find-by-id.hit',
    at: { call: 1, kind: 'text' },
    message: 'findById must return the stored fields'
  },
  {
    name: 'read.find-by-id.hit',
    at: { call: 1, kind: 'field:id:null' },
    message: 'findById must return the stored fields'
  },
  {
    name: 'read.find-by-id.hit',
    at: { call: 1, kind: 'field:id:text' },
    message: 'findById must return the stored fields'
  },
  {
    name: 'read.find-by-id.hit',
    at: { call: 1, kind: 'field:displayName:null' },
    message: 'findById must return the stored fields'
  },
  {
    name: 'read.find-by-id.hit',
    at: { call: 1, kind: 'field:displayName:text' },
    message: 'findById must return the stored fields'
  },
  {
    name: 'read.find-by-id.hit',
    at: { call: 1, kind: 'field:metadata:text' },
    message: 'findById must return the metadata'
  },
  {
    name: 'read.find-by-id.miss',
    at: { call: 0, kind: 'text' },
    message: 'findById must return null for an id nothing holds'
  },
  {
    name: 'read.find-by-id.exact',
    at: { call: 0, kind: 'field:id:text' },
    message: 'the arrangement must differ from the stored id in case'
  },
  {
    name: 'read.find-by-id.exact',
    at: { call: 1, kind: 'text' },
    message: 'findById must compare the id exactly, not case-insensitively'
  },
  {
    name: 'read.find-by-host-label',
    at: { call: 0, kind: 'text' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'read.find-by-host-label',
    at: { call: 0, kind: 'field:id:null' },
    message: 'findByHostLabel must return the tenant that owns the label'
  },
  {
    name: 'read.find-by-host-label',
    at: { call: 0, kind: 'field:id:text' },
    message: 'findByHostLabel must return the tenant that owns the label'
  },
  {
    name: 'read.find-by-host-label',
    at: { call: 0, kind: 'field:hostLabel:null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'read.find-by-host-label',
    at: { call: 0, kind: 'field:hostLabel:text' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'read.find-by-host-label',
    at: { call: 1, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'read.find-by-host-label',
    at: { call: 1, kind: 'text' },
    message: 'findByHostLabel must return the tenant that owns the label'
  },
  {
    name: 'read.find-by-host-label',
    at: { call: 1, kind: 'field:id:null' },
    message: 'findByHostLabel must return the tenant that owns the label'
  },
  {
    name: 'read.find-by-host-label',
    at: { call: 1, kind: 'field:id:text' },
    message: 'findByHostLabel must return the tenant that owns the label'
  },
  {
    name: 'read.find-by-host-label',
    at: { call: 2, kind: 'text' },
    message: 'findByHostLabel must return null for a label nothing holds'
  },
  {
    name: 'read.find-by-domain',
    at: { call: 0, kind: 'field:id:null' },
    message: 'findByDomain must find the tenant by each of its domains'
  },
  {
    name: 'read.find-by-domain',
    at: { call: 0, kind: 'field:id:text' },
    message: 'findByDomain must find the tenant by each of its domains'
  },
  {
    name: 'read.find-by-domain',
    at: { call: 0, kind: 'field:domains:text' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'read.find-by-domain',
    at: { call: 1, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'read.find-by-domain',
    at: { call: 1, kind: 'text' },
    message: 'findByDomain must find the tenant by each of its domains'
  },
  {
    name: 'read.find-by-domain',
    at: { call: 1, kind: 'field:id:null' },
    message: 'findByDomain must find the tenant by each of its domains'
  },
  {
    name: 'read.find-by-domain',
    at: { call: 1, kind: 'field:id:text' },
    message: 'findByDomain must find the tenant by each of its domains'
  },
  {
    name: 'read.find-by-domain',
    at: { call: 2, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'read.find-by-domain',
    at: { call: 2, kind: 'text' },
    message: 'findByDomain must find the tenant by each of its domains'
  },
  {
    name: 'read.find-by-domain',
    at: { call: 2, kind: 'field:id:null' },
    message: 'findByDomain must find the tenant by each of its domains'
  },
  {
    name: 'read.find-by-domain',
    at: { call: 2, kind: 'field:id:text' },
    message: 'findByDomain must find the tenant by each of its domains'
  },
  {
    name: 'read.find-by-domain',
    at: { call: 3, kind: 'text' },
    message: 'findByDomain must return null for a host nothing holds'
  },
  {
    name: 'read.find-by-domain.not-a-label',
    at: { call: 1, kind: 'text' },
    message: 'findByDomain must not answer for a host label'
  },
  {
    name: 'read.row-shape',
    at: { call: 0, kind: 'text' },
    message: 'findById must return the stored tenant'
  },
  {
    name: 'read.row-shape',
    at: { call: 0, kind: 'field:id:null' },
    message: 'findById must return the stored tenant'
  },
  {
    name: 'read.row-shape',
    at: { call: 0, kind: 'field:id:text' },
    message: 'findById must return the stored tenant'
  },
  {
    name: 'read.row-shape',
    at: { call: 1, kind: 'null' },
    message: 'findById must return the stored tenant'
  },
  { name: 'read.row-shape', at: { call: 1, kind: 'text' }, message: 'createdAt must be a Date' },
  {
    name: 'read.row-shape',
    at: { call: 1, kind: 'field:domains:null' },
    message: 'domains must be an array'
  },
  {
    name: 'read.row-shape',
    at: { call: 1, kind: 'field:domains:text' },
    message: 'domains must be an array'
  },
  {
    name: 'read.row-shape',
    at: { call: 1, kind: 'field:status:null' },
    message: 'status must be one of TENANT_STATUSES'
  },
  {
    name: 'read.row-shape',
    at: { call: 1, kind: 'field:status:text' },
    message: 'status must be one of TENANT_STATUSES'
  },
  {
    name: 'read.row-shape',
    at: { call: 1, kind: 'field:createdAt:null' },
    message: 'createdAt must be a Date'
  },
  {
    name: 'read.row-shape',
    at: { call: 1, kind: 'field:createdAt:text' },
    message: 'createdAt must be a Date'
  },
  {
    name: 'read.row-shape',
    at: { call: 1, kind: 'field:suspendedAt:text' },
    message: 'a new tenant has no suspension or deletion instant'
  },
  {
    name: 'read.row-shape',
    at: { call: 1, kind: 'field:deletionScheduledFor:text' },
    message: 'a new tenant has no suspension or deletion instant'
  },
  {
    name: 'read.row-shape',
    at: { call: 1, kind: 'field:version:null' },
    message: 'version must be an integer from 1'
  },
  {
    name: 'read.row-shape',
    at: { call: 1, kind: 'field:version:text' },
    message: 'version must be an integer from 1'
  },
  {
    name: 'read.row-is-a-copy',
    at: { call: 0, kind: 'text' },
    message: 'findById must return the stored tenant'
  },
  {
    name: 'read.row-is-a-copy',
    at: { call: 0, kind: 'field:id:null' },
    message: 'findById must return the stored tenant'
  },
  {
    name: 'read.row-is-a-copy',
    at: { call: 0, kind: 'field:id:text' },
    message: 'findById must return the stored tenant'
  },
  {
    name: 'read.row-is-a-copy',
    at: { call: 1, kind: 'null' },
    message: 'findById must return the stored tenant'
  },
  {
    name: 'read.row-is-a-copy',
    at: { call: 2, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'read.row-is-a-copy',
    at: { call: 2, kind: 'field:metadata:text' },
    message: 'changing a returned row must not change the stored one'
  },
  {
    name: 'write.create.stores',
    at: { call: 0, kind: 'text' },
    message: 'create must store version 1'
  },
  {
    name: 'write.create.stores',
    at: { call: 0, kind: 'field:id:null' },
    message: 'the row create returns must hold every field as given, but differs in id'
  },
  {
    name: 'write.create.stores',
    at: { call: 0, kind: 'field:id:text' },
    message: 'the row create returns must hold every field as given, but differs in id'
  },
  {
    name: 'write.create.stores',
    at: { call: 0, kind: 'field:hostLabel:null' },
    message: 'the row create returns must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.create.stores',
    at: { call: 0, kind: 'field:hostLabel:text' },
    message: 'the row create returns must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.create.stores',
    at: { call: 0, kind: 'field:domains:text' },
    message: 'the row create returns must hold every field as given, but differs in domains'
  },
  {
    name: 'write.create.stores',
    at: { call: 0, kind: 'field:domains:empty' },
    message: 'the row create returns must hold every field as given, but differs in domains'
  },
  {
    name: 'write.create.stores',
    at: { call: 0, kind: 'field:domains:dup' },
    message: 'the row create returns must hold every field as given, but differs in domains'
  },
  {
    name: 'write.create.stores',
    at: { call: 0, kind: 'field:displayName:null' },
    message: 'the row create returns must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.create.stores',
    at: { call: 0, kind: 'field:displayName:text' },
    message: 'the row create returns must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.create.stores',
    at: { call: 0, kind: 'field:status:null' },
    message: 'the row create returns must hold every field as given, but differs in status'
  },
  {
    name: 'write.create.stores',
    at: { call: 0, kind: 'field:status:text' },
    message: 'the row create returns must hold every field as given, but differs in status'
  },
  {
    name: 'write.create.stores',
    at: { call: 0, kind: 'field:createdAt:null' },
    message: 'the row create returns must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.create.stores',
    at: { call: 0, kind: 'field:metadata:text' },
    message: 'the row create returns must hold every field as given, but differs in metadata'
  },
  {
    name: 'write.create.stores',
    at: { call: 0, kind: 'field:version:null' },
    message: 'create must store version 1'
  },
  {
    name: 'write.create.stores',
    at: { call: 0, kind: 'field:version:text' },
    message: 'create must store version 1'
  },
  {
    name: 'write.create.stores',
    at: { call: 1, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.create.stores',
    at: { call: 1, kind: 'field:id:null' },
    message: 'the row create stores must hold every field as given, but differs in id'
  },
  {
    name: 'write.create.stores',
    at: { call: 1, kind: 'field:id:text' },
    message: 'the row create stores must hold every field as given, but differs in id'
  },
  {
    name: 'write.create.stores',
    at: { call: 1, kind: 'field:hostLabel:null' },
    message: 'the row create stores must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.create.stores',
    at: { call: 1, kind: 'field:hostLabel:text' },
    message: 'the row create stores must hold every field as given, but differs in hostLabel'
  },
  {
    name: 'write.create.stores',
    at: { call: 1, kind: 'field:domains:text' },
    message: 'the row create stores must hold every field as given, but differs in domains'
  },
  {
    name: 'write.create.stores',
    at: { call: 1, kind: 'field:domains:empty' },
    message: 'the row create stores must hold every field as given, but differs in domains'
  },
  {
    name: 'write.create.stores',
    at: { call: 1, kind: 'field:domains:dup' },
    message: 'the row create stores must hold every field as given, but differs in domains'
  },
  {
    name: 'write.create.stores',
    at: { call: 1, kind: 'field:displayName:null' },
    message: 'the row create stores must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.create.stores',
    at: { call: 1, kind: 'field:displayName:text' },
    message: 'the row create stores must hold every field as given, but differs in displayName'
  },
  {
    name: 'write.create.stores',
    at: { call: 1, kind: 'field:status:null' },
    message: 'the row create stores must hold every field as given, but differs in status'
  },
  {
    name: 'write.create.stores',
    at: { call: 1, kind: 'field:status:text' },
    message: 'the row create stores must hold every field as given, but differs in status'
  },
  {
    name: 'write.create.stores',
    at: { call: 1, kind: 'field:createdAt:null' },
    message: 'the row create stores must hold every field as given, but differs in createdAt'
  },
  {
    name: 'write.create.stores',
    at: { call: 1, kind: 'field:metadata:text' },
    message: 'the row create stores must hold every field as given, but differs in metadata'
  },
  {
    name: 'write.create.stores',
    at: { call: 2, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.create.stores',
    at: { call: 2, kind: 'text' },
    message: 'a stored tenant must be found by its domain'
  },
  {
    name: 'write.create.stores',
    at: { call: 2, kind: 'field:id:null' },
    message: 'a stored tenant must be found by its domain'
  },
  {
    name: 'write.create.stores',
    at: { call: 2, kind: 'field:id:text' },
    message: 'a stored tenant must be found by its domain'
  },
  {
    name: 'write.create.stores',
    at: { call: 3, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.create.stores',
    at: { call: 3, kind: 'text' },
    message: 'a stored tenant must be found by its label'
  },
  {
    name: 'write.create.stores',
    at: { call: 3, kind: 'field:id:null' },
    message: 'a stored tenant must be found by its label'
  },
  {
    name: 'write.create.stores',
    at: { call: 3, kind: 'field:id:text' },
    message: 'a stored tenant must be found by its label'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 0, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 0, kind: 'field:id:null' },
    message:
      'the row create returns for a suspended tenant must hold every field as given, but differs in id'
  },
  {
    name: 'write.create.stores-status',
    at: { call: 0, kind: 'field:id:text' },
    message:
      'the row create returns for a suspended tenant must hold every field as given, but differs in id'
  }
]
