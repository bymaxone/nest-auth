/**
 * @fileoverview Part 10 of 14 of the exact failure messages of the tenant registry kit's assertions: each row
 * names a case, the answer to alter, how, and what the case then says. Spec-only data.
 *
 * @layer Testing
 */

import type { TenantMessageRow } from './tenant-message-rows'

/** Part 10 of the pinned failure messages: each row alters one answer of a correct registry and names what the case then says. */
export const tenantMessageRows10: readonly TenantMessageRow[] = [
  {
    name: 'read.near-miss.id',
    at: { call: 3, kind: 'text' },
    message:
      'findById must answer null for an id one character longer than a stored id of 128 characters, which is not a stored value'
  },
  {
    name: 'read.near-miss.id',
    at: { call: 4, kind: 'text' },
    message:
      'findById must answer null for a text whose last character is a `_` pattern, which is not a stored value'
  },
  {
    name: 'read.near-miss.id',
    at: { call: 5, kind: 'text' },
    message:
      'findById must answer null for a text that ends in a `%` pattern, which is not a stored value'
  },
  {
    name: 'read.near-miss.id',
    at: { call: 6, kind: 'text' },
    message: 'findById must answer null for a `%` alone, which is not a stored value'
  },
  {
    name: 'read.near-miss.id',
    at: { call: 7, kind: 'text' },
    message: 'findById must answer null for a `_` alone, which is not a stored value'
  },
  {
    name: 'read.near-miss.domain',
    at: { call: 1, kind: 'text' },
    message:
      'findByDomain must answer null for a subdomain of a stored domain, which is not a stored value'
  },
  {
    name: 'read.near-miss.domain',
    at: { call: 2, kind: 'text' },
    message:
      'findByDomain must answer null for the parent of a stored domain, which is not a stored value'
  },
  {
    name: 'read.near-miss.domain',
    at: { call: 3, kind: 'text' },
    message:
      'findByDomain must answer null for a stored domain with a label after it, which is not a stored value'
  },
  {
    name: 'read.near-miss.domain',
    at: { call: 4, kind: 'text' },
    message:
      'findByDomain must answer null for a stored domain behind `www.`, which is not a stored value'
  },
  {
    name: 'read.near-miss.domain',
    at: { call: 5, kind: 'text' },
    message:
      'findByDomain must answer null for a stored label under an unrelated domain, which is not a stored value'
  },
  {
    name: 'read.near-miss.domain',
    at: { call: 6, kind: 'text' },
    message:
      'findByDomain must answer null for a text whose last character is a `_` pattern, which is not a stored value'
  },
  {
    name: 'read.near-miss.domain',
    at: { call: 7, kind: 'text' },
    message:
      'findByDomain must answer null for a text that ends in a `%` pattern, which is not a stored value'
  },
  {
    name: 'read.near-miss.domain',
    at: { call: 8, kind: 'text' },
    message: 'findByDomain must answer null for a `%` alone, which is not a stored value'
  },
  {
    name: 'read.near-miss.domain',
    at: { call: 9, kind: 'text' },
    message: 'findByDomain must answer null for a `_` alone, which is not a stored value'
  },
  {
    name: 'read.near-miss.label',
    at: { call: 1, kind: 'text' },
    message:
      'findByHostLabel must answer null for a proper prefix of a stored label, which is not a stored value'
  },
  {
    name: 'read.near-miss.label',
    at: { call: 2, kind: 'text' },
    message:
      'findByHostLabel must answer null for a stored label with one more character, which is not a stored value'
  },
  {
    name: 'read.near-miss.label',
    at: { call: 3, kind: 'text' },
    message:
      'findByHostLabel must answer null for a stored label under an unrelated domain, which is not a stored value'
  },
  {
    name: 'read.near-miss.label',
    at: { call: 4, kind: 'text' },
    message:
      'findByHostLabel must answer null for a text whose last character is a `_` pattern, which is not a stored value'
  },
  {
    name: 'read.near-miss.label',
    at: { call: 5, kind: 'text' },
    message:
      'findByHostLabel must answer null for a text that ends in a `%` pattern, which is not a stored value'
  },
  {
    name: 'read.near-miss.label',
    at: { call: 6, kind: 'text' },
    message: 'findByHostLabel must answer null for a `%` alone, which is not a stored value'
  },
  {
    name: 'read.near-miss.label',
    at: { call: 7, kind: 'text' },
    message: 'findByHostLabel must answer null for a `_` alone, which is not a stored value'
  },
  {
    name: 'write.create.conflict.domain-case',
    at: { call: 1, kind: 'field:domains:text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.create.conflict.domain-case',
    at: { call: 1, kind: 'field:domains:empty' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.create.conflict.domain-case',
    at: { call: 2, kind: 'reject:id' },
    message: 'domains must be unique case-insensitively'
  },
  {
    name: 'write.create.conflict.domain-case',
    at: { call: 2, kind: 'reject:hostLabel' },
    message: 'domains must be unique case-insensitively'
  },
  {
    name: 'write.create.conflict.domain-case',
    at: { call: 2, kind: 'reject:text' },
    message: 'a unique collision must reject with tenantConflict(field)'
  },
  {
    name: 'write.create.conflict.domain-case',
    at: { call: 2, kind: 'accept' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.create.concurrent.domain-case',
    at: { call: 2, kind: 'reject:id' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.create.concurrent.domain-case',
    at: { call: 2, kind: 'reject:hostLabel' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.create.concurrent.domain-case',
    at: { call: 2, kind: 'reject:text' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.create.concurrent.domain-case',
    at: { call: 2, kind: 'accept' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.create.concurrent.domain-case',
    at: { call: 3, kind: 'null' },
    message: 'a create race must store its winner'
  },
  {
    name: 'write.create.concurrent.domain-case',
    at: { call: 3, kind: 'text' },
    message: 'a create race must store its winner'
  },
  {
    name: 'write.create.concurrent.domain-case',
    at: { call: 3, kind: 'field:displayName:null' },
    message: 'a create race must store its winner'
  },
  {
    name: 'write.create.concurrent.domain-case',
    at: { call: 3, kind: 'field:displayName:text' },
    message: 'a create race must store its winner'
  },
  {
    name: 'write.create.concurrent.domain-case',
    at: { call: 5, kind: 'text' },
    message: 'the loser of a create race must leave its id, label and domains free'
  },
  {
    name: 'write.create.concurrent.domain-case',
    at: { call: 6, kind: 'text' },
    message: 'the loser of a create race must leave its id, label and domains free'
  },
  {
    name: 'write.update.conflict',
    at: { call: 0, kind: 'text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 0, kind: 'field:hostLabel:null' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 0, kind: 'field:hostLabel:text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 0, kind: 'field:domains:text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 0, kind: 'field:domains:empty' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 1, kind: 'text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 1, kind: 'field:id:null' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 1, kind: 'field:id:text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 1, kind: 'field:hostLabel:null' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 1, kind: 'field:hostLabel:text' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 1, kind: 'field:domains:empty' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 1, kind: 'field:domains:dup' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 1, kind: 'field:version:null' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 1, kind: 'field:version:text' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 4, kind: 'reject:id' },
    message: 'taking a held label must conflict on `hostLabel`'
  },
  {
    name: 'write.update.conflict',
    at: { call: 4, kind: 'reject:domain' },
    message: 'taking a held label must conflict on `hostLabel`'
  },
  {
    name: 'write.update.conflict',
    at: { call: 4, kind: 'reject:text' },
    message: 'a unique collision must reject with tenantConflict(field)'
  },
  {
    name: 'write.update.conflict',
    at: { call: 4, kind: 'accept' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 5, kind: 'reject:id' },
    message: 'taking a held domain must conflict on `domain`'
  },
  {
    name: 'write.update.conflict',
    at: { call: 5, kind: 'reject:hostLabel' },
    message: 'taking a held domain must conflict on `domain`'
  },
  {
    name: 'write.update.conflict',
    at: { call: 5, kind: 'reject:text' },
    message: 'a unique collision must reject with tenantConflict(field)'
  },
  {
    name: 'write.update.conflict',
    at: { call: 5, kind: 'accept' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 6, kind: 'reject:id' },
    message: 'domains must be unique case-insensitively on update too'
  },
  {
    name: 'write.update.conflict',
    at: { call: 6, kind: 'reject:hostLabel' },
    message: 'domains must be unique case-insensitively on update too'
  },
  {
    name: 'write.update.conflict',
    at: { call: 6, kind: 'reject:text' },
    message: 'a unique collision must reject with tenantConflict(field)'
  },
  {
    name: 'write.update.conflict',
    at: { call: 6, kind: 'accept' },
    message: 'the call resolved, and a rejection was required'
  },
  {
    name: 'write.update.conflict',
    at: { call: 7, kind: 'null' },
    message: 'a stored tenant was expected, and the lookup returned null'
  },
  {
    name: 'write.update.conflict',
    at: { call: 7, kind: 'field:hostLabel:null' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 7, kind: 'field:hostLabel:text' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 7, kind: 'field:domains:empty' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 7, kind: 'field:domains:dup' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 7, kind: 'field:version:null' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.conflict',
    at: { call: 7, kind: 'field:version:text' },
    message: 'a conflicting update must write nothing and keep the version'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 0, kind: 'text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 0, kind: 'field:id:null' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 0, kind: 'field:id:text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 0, kind: 'field:version:null' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 0, kind: 'field:version:text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 1, kind: 'text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 1, kind: 'field:id:null' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 1, kind: 'field:id:text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 1, kind: 'field:version:null' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 1, kind: 'field:version:text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 5, kind: 'reject:id' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 5, kind: 'reject:hostLabel' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 5, kind: 'reject:text' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.update.concurrent.domain-case',
    at: { call: 5, kind: 'accept' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'list.no-search',
    at: { call: 0, kind: 'text' },
    message: 'a list without a search must return the newest rows first'
  },
  {
    name: 'list.no-search.status',
    at: { call: 0, kind: 'text' },
    message: 'a list without a search must drop the rows of the other statuses'
  },
  {
    name: 'list.no-search.status',
    at: { call: 1, kind: 'text' },
    message: 'a list without a search must keep only the rows of the status'
  },
  {
    name: 'list.no-search.status-pages',
    at: { call: 0, kind: 'null' },
    message:
      'following the cursor of a list with a status and no search must keep the status on every page'
  },
  {
    name: 'list.no-search.pages',
    at: { call: 0, kind: 'text' },
    message:
      'following the cursor of a list without a search must return each newest row once, in order'
  },
  {
    name: 'list.no-search.pages',
    at: { call: 3, kind: 'field:items:text' },
    message: 'a page of one row must hold one row'
  },
  {
    name: 'list.no-search.pages',
    at: { call: 3, kind: 'field:nextCursor:null' },
    message: 'a list that holds more rows must give a cursor'
  },
  {
    name: 'list.keyset-while-writing',
    at: { call: 0, kind: 'text' },
    message:
      'a cursor taken before a newer tenant was created must return every older row exactly once'
  },
  {
    name: 'list.keyset-while-writing',
    at: { call: 3, kind: 'field:nextCursor:null' },
    message: 'the arrangement must leave a second page'
  },
  {
    name: 'write.race.create-update.domain',
    at: { call: 0, kind: 'text' },
    message: 'concurrent writes that take one domain must have exactly one winner, not 2'
  },
  {
    name: 'write.race.create-update.domain',
    at: { call: 2, kind: 'reject:id' },
    message: 'the loser of a race for one domain must reject with tenantConflict naming `domain`'
  },
  {
    name: 'write.race.create-update.host-label',
    at: { call: 0, kind: 'text' },
    message: 'concurrent writes that take one hostLabel must have exactly one winner, not 2'
  },
  {
    name: 'write.race.create-update.host-label',
    at: { call: 2, kind: 'reject:id' },
    message:
      'the loser of a race for one hostLabel must reject with tenantConflict naming `hostLabel`'
  },
  {
    name: 'state.create.applied',
    at: { call: 0, kind: 'null' },
    message: 'the row create returns must return the stored tenant, and it returned null'
  },
  {
    name: 'state.create.applied',
    at: { call: 0, kind: 'field:id:null' },
    message:
      'the row create returns must return every field and the version as stored, but differs in id'
  },
  {
    name: 'state.create.applied',
    at: { call: 0, kind: 'field:hostLabel:null' },
    message:
      'the row create returns must return every field and the version as stored, but differs in hostLabel'
  }
]
