/**
 * @fileoverview The failure message of each platform kit assertion that one altered answer of a
 * correct store reaches: a case, the repository call to alter, how, and what the case then says.
 * Spec-only data, replayed by `platform-user-conformance.messages.spec.ts`.
 *
 * @layer Testing
 */

import type { Perturbation } from './message-probes'

/** A case, the answer to alter and the message that follows. */
export interface AnswerRow {
  readonly name: string
  readonly at: Perturbation
  readonly message: string
}

export const answerRows: readonly AnswerRow[] = [
  {
    name: 'read.count-tallies',
    at: { call: 3, kind: 'field:byRole.SUPPORT:num' },
    message: 'count must tally the members'
  },
  {
    name: 'read.count-tallies',
    at: { call: 3, kind: 'field:byRole:text' },
    message: 'count must tally the admins'
  },
  {
    name: 'read.count-tallies',
    at: { call: 3, kind: 'field:byStatus.SUSPENDED:num' },
    message: 'count must tally the blocked accounts'
  },
  {
    name: 'read.count-tallies',
    at: { call: 3, kind: 'field:byStatus:text' },
    message: 'count must tally the active accounts'
  },
  {
    name: 'read.count-tallies',
    at: { call: 3, kind: 'text' },
    message: 'count must total the accounts'
  },
  {
    name: 'read.list-cursor-restarts',
    at: { call: 0, kind: 'text' },
    message: 'a malformed cursor must restart from the first page'
  },
  {
    name: 'read.list-filters',
    at: { call: 0, kind: 'text' },
    message: 'the query must match the name, ignoring case'
  },
  {
    name: 'read.list-filters',
    at: { call: 1, kind: 'text' },
    message: 'the statuses filter must select exactly the named statuses'
  },
  {
    name: 'read.list-filters',
    at: { call: 5, kind: 'field:items:text' },
    message: 'the query must match the e-mail, ignoring case'
  },
  {
    name: 'read.list-filters',
    at: { call: 6, kind: 'field:items:text' },
    message: 'the query and the statuses must combine with AND'
  },
  {
    name: 'read.list-filters',
    at: { call: 7, kind: 'field:items:text' },
    message: 'an account that matches the query and one of the statuses must be returned'
  },
  {
    name: 'read.list-filters',
    at: { call: 8, kind: 'field:items:text' },
    message: 'a query that matches one account must not return the others the statuses allow'
  },
  {
    name: 'read.list-limit-bounds',
    at: { call: 0, kind: 'text' },
    message: 'a limit of 1 must walk every account exactly once'
  },
  {
    name: 'read.list-limit-bounds',
    at: { call: 3, kind: 'field:items:text' },
    message: 'a limit of 1 must return one row'
  },
  {
    name: 'read.list-limit-bounds',
    at: { call: 3, kind: 'field:nextCursor:null' },
    message: 'a limit of 1 over several accounts must answer a cursor'
  },
  {
    name: 'read.list-limit-bounds',
    at: { call: 7, kind: 'field:items:empty' },
    message: 'a limit of 100 must be honored and return every account when fewer exist'
  },
  {
    name: 'read.list-limit-bounds',
    at: { call: 7, kind: 'field:nextCursor:text' },
    message: 'a limit of 100 over fewer accounts must answer no cursor'
  },
  {
    name: 'read.list-order-and-paging',
    at: { call: 0, kind: 'field:id:null' },
    message: 'rows must come in (createdAt DESC, id DESC) order, each exactly once across the pages'
  },
  {
    name: 'read.list-order-and-paging',
    at: { call: 4, kind: 'field:items:text' },
    message: 'a page must hold at most `limit` rows'
  },
  {
    name: 'read.list-order-and-paging',
    at: { call: 4, kind: 'field:nextCursor:null' },
    message: 'a page that leaves rows behind must answer a cursor'
  },
  {
    name: 'read.list-order-and-paging',
    at: { call: 4, kind: 'field:nextCursor:text' },
    message: 'a final page that exactly fills the limit must answer a null cursor'
  },
  {
    name: 'read.list-safe-projection',
    at: { call: 2, kind: 'field:items.0.passwordHash:text' },
    message:
      'a listed row must carry only the safe fields of an account, not even a secret key as undefined'
  },
  {
    name: 'read.list-safe-projection',
    at: { call: 2, kind: 'field:items:text' },
    message: 'list must return the accounts that were seeded'
  },
  {
    name: 'write.concurrent.two-blocks-keep-an-admin',
    at: { call: 0, kind: 'text' },
    message:
      'two blocks: one write must apply and the other must answer last_admin, got not_found,ok'
  },
  {
    name: 'write.concurrent.two-blocks-keep-an-admin',
    at: { call: 1, kind: 'text' },
    message:
      'two blocks: one write must apply and the other must answer last_admin, got ok,not_found'
  },
  {
    name: 'write.concurrent.two-blocks-keep-an-admin',
    at: { call: 2, kind: 'null' },
    message:
      'two blocks: one write must apply and the other must answer last_admin, got ,last_admin'
  },
  {
    name: 'write.concurrent.two-blocks-keep-an-admin',
    at: { call: 2, kind: 'text' },
    message:
      'two blocks: one write must apply and the other must answer last_admin, got perturbed,last_admin'
  },
  {
    name: 'write.concurrent.two-blocks-keep-an-admin',
    at: { call: 3, kind: 'null' },
    message: 'two blocks: one write must apply and the other must answer last_admin, got ok,'
  },
  {
    name: 'write.concurrent.two-blocks-keep-an-admin',
    at: { call: 3, kind: 'text' },
    message:
      'two blocks: one write must apply and the other must answer last_admin, got ok,perturbed'
  },
  {
    name: 'write.concurrent.two-blocks-keep-an-admin',
    at: { call: 4, kind: 'field:items:text' },
    message: 'two blocks: exactly one admin must remain'
  },
  {
    name: 'write.concurrent.two-demotions-keep-an-admin',
    at: { call: 0, kind: 'text' },
    message:
      'two demotions: one write must apply and the other must answer last_admin, got not_found,ok'
  },
  {
    name: 'write.concurrent.two-demotions-keep-an-admin',
    at: { call: 1, kind: 'text' },
    message:
      'two demotions: one write must apply and the other must answer last_admin, got ok,not_found'
  },
  {
    name: 'write.concurrent.two-demotions-keep-an-admin',
    at: { call: 2, kind: 'null' },
    message:
      'two demotions: one write must apply and the other must answer last_admin, got ,last_admin'
  },
  {
    name: 'write.concurrent.two-demotions-keep-an-admin',
    at: { call: 2, kind: 'text' },
    message:
      'two demotions: one write must apply and the other must answer last_admin, got perturbed,last_admin'
  },
  {
    name: 'write.concurrent.two-demotions-keep-an-admin',
    at: { call: 3, kind: 'null' },
    message: 'two demotions: one write must apply and the other must answer last_admin, got ok,'
  },
  {
    name: 'write.concurrent.two-demotions-keep-an-admin',
    at: { call: 3, kind: 'text' },
    message:
      'two demotions: one write must apply and the other must answer last_admin, got ok,perturbed'
  },
  {
    name: 'write.concurrent.two-demotions-keep-an-admin',
    at: { call: 4, kind: 'field:items:text' },
    message: 'two demotions: exactly one admin must remain'
  },
  {
    name: 'write.create-concurrent',
    at: { call: 4, kind: 'field:items:text' },
    message: 'concurrent creates must leave one row'
  },
  {
    name: 'write.create-duplicate',
    at: { call: 0, kind: 'text' },
    message: 'a refused create must leave the first account unchanged, its hash included'
  },
  {
    name: 'write.create-duplicate',
    at: { call: 4, kind: 'field:items:text' },
    message: 'a refused create must not write a second row'
  },
  {
    name: 'write.create-ok',
    at: { call: 0, kind: 'field:id:null' },
    message: 'findByEmail must find the account create stored'
  },
  {
    name: 'write.create-ok',
    at: { call: 0, kind: 'field:mfaEnabled:text' },
    message: 'a created account must start with MFA disabled'
  },
  {
    name: 'write.create-ok',
    at: { call: 0, kind: 'field:passwordHash:null' },
    message: 'create must store the hash it was given'
  },
  {
    name: 'write.create-ok',
    at: { call: 0, kind: 'field:role:null' },
    message: 'create must store the role and the status it was given'
  },
  {
    name: 'write.create-ok',
    at: { call: 0, kind: 'text' },
    message: 'create must store the e-mail and the name it was given'
  },
  {
    name: 'write.create-ok',
    at: { call: 2, kind: 'field:items.0.email:text' },
    message: 'list must return the account create stored'
  },
  {
    name: 'write.create-ok',
    at: { call: 2, kind: 'field:items:text' },
    message: 'list must return an account that was seeded'
  },
  {
    name: 'write.role.blocked-sole-holder',
    at: { call: 0, kind: 'text' },
    message:
      'a role write on the only admin must answer last_admin even when that admin is already in a blocked status'
  },
  {
    name: 'write.role.blocked-sole-holder',
    at: { call: 2, kind: 'field:items.0.role:text' },
    message: 'last_admin must write nothing'
  },
  {
    name: 'write.role.blocked-sole-holder',
    at: { call: 2, kind: 'field:items:text' },
    message: 'list must return an account that was seeded'
  },
  {
    name: 'write.role.last-admin',
    at: { call: 0, kind: 'text' },
    message:
      'demoting the only admin outside a blocked status must answer last_admin, a blocked admin does not count'
  },
  {
    name: 'write.role.last-admin',
    at: { call: 3, kind: 'field:items:text' },
    message: 'last_admin must write nothing'
  },
  {
    name: 'write.role.last-admin',
    at: { call: 4, kind: 'null' },
    message: 'without a protectedRole there is no last-holder check'
  },
  {
    name: 'write.role.last-admin',
    at: { call: 5, kind: 'text' },
    message: 'a role write on an account that is not a holder is never last_admin'
  },
  {
    name: 'write.role.ok-and-not-found',
    at: { call: 0, kind: 'text' },
    message: 'a matching role write must answer ok'
  },
  {
    name: 'write.role.ok-and-not-found',
    at: { call: 3, kind: 'field:items:text' },
    message: 'list must return an account that was seeded'
  },
  {
    name: 'write.role.ok-and-not-found',
    at: { call: 4, kind: 'null' },
    message: 'a role write on an account that does not exist must answer not_found'
  },
  {
    name: 'write.role.pair-compare',
    at: { call: 0, kind: 'text' },
    message: 'a role write whose expected status is stale must answer role_changed'
  },
  {
    name: 'write.role.pair-compare',
    at: { call: 3, kind: 'null' },
    message: 'a role write whose expected role is stale must answer role_changed'
  },
  {
    name: 'write.role.pair-compare',
    at: { call: 4, kind: 'field:items:text' },
    message: 'list must return an account that was seeded'
  },
  {
    name: 'write.role.spelling-other-holder',
    at: { call: 0, kind: 'text' },
    message:
      'an admin stored in a blocked status counts as blocked when blockedStatuses spells it in another letter case, so demoting the only other admin must answer last_admin'
  },
  {
    name: 'write.status.blocked-sole-holder',
    at: { call: 0, kind: 'text' },
    message:
      'writing a blocked status on the only admin must answer last_admin even when that admin is already in a blocked status'
  },
  {
    name: 'write.status.blocked-sole-holder',
    at: { call: 2, kind: 'field:items.0.status:text' },
    message: 'last_admin must write nothing'
  },
  {
    name: 'write.status.blocked-sole-holder',
    at: { call: 2, kind: 'field:items:text' },
    message: 'list must return an account that was seeded'
  },
  {
    name: 'write.status.last-admin',
    at: { call: 0, kind: 'text' },
    message: 'blocking the only admin outside a blocked status must answer last_admin'
  },
  {
    name: 'write.status.last-admin',
    at: { call: 3, kind: 'field:items:text' },
    message: 'list must return an account that was seeded'
  },
  {
    name: 'write.status.last-admin',
    at: { call: 4, kind: 'text' },
    message: 'blocking a non-admin is never the last admin'
  },
  {
    name: 'write.status.last-admin',
    at: { call: 6, kind: 'text' },
    message: 'writing a status that is not blocked is never the last admin'
  },
  {
    name: 'write.status.ok-and-not-found',
    at: { call: 0, kind: 'text' },
    message: 'a matching status write must answer ok'
  },
  {
    name: 'write.status.ok-and-not-found',
    at: { call: 3, kind: 'field:items:text' },
    message: 'list must return an account that was seeded'
  },
  {
    name: 'write.status.ok-and-not-found',
    at: { call: 4, kind: 'null' },
    message: 'a status write on an account that does not exist must answer not_found'
  },
  {
    name: 'write.status.pair-compare',
    at: { call: 0, kind: 'text' },
    message: 'a status write whose expected status is stale must answer status_changed'
  },
  {
    name: 'write.status.pair-compare',
    at: { call: 3, kind: 'null' },
    message: 'a status write whose expected role is stale must answer status_changed'
  },
  {
    name: 'write.status.pair-compare',
    at: { call: 4, kind: 'field:items:text' },
    message: 'list must return an account that was seeded'
  },
  {
    name: 'write.status.spelling-other-holder',
    at: { call: 0, kind: 'text' },
    message:
      'an admin stored in a blocked status counts as blocked when blockedStatuses spells it in another letter case, so blocking the only other admin must answer last_admin'
  },
  {
    name: 'write.status.spelling-written',
    at: { call: 0, kind: 'text' },
    message:
      'a status that blockedStatuses spells in another letter case is blocked, so blocking the only admin with it must answer last_admin'
  }
]
