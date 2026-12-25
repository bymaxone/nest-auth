/**
 * @fileoverview Part 19 of 19 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 19 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows19: readonly TenantMessageRow[] = [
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
