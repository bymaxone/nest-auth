/**
 * @fileoverview The failure message of each assertion of the race, rule-order and tie cases that one
 * altered answer of a correct store reaches: a case, the repository call to alter, how, and what the
 * case then says. Spec-only data, replayed by `platform-user-conformance.messages.spec.ts`.
 *
 * @layer Testing
 */

import type { AnswerRow } from './platform-user-answer-rows'

export const raceAnswerRows: readonly AnswerRow[] = [
  {
    name: 'write.concurrent.role-and-status-share-the-guard',
    at: { call: 0, kind: 'text' },
    message:
      'a role write and a status write that race to remove the last two admins: one must apply and the other must answer last_admin, got not_found,ok'
  },
  {
    name: 'write.concurrent.role-and-status-share-the-guard',
    at: { call: 1, kind: 'text' },
    message:
      'a role write and a status write that race to remove the last two admins: one must apply and the other must answer last_admin, got ok,not_found'
  },
  {
    name: 'write.concurrent.role-and-status-share-the-guard',
    at: { call: 2, kind: 'null' },
    message:
      'a role write and a status write that race to remove the last two admins: one must apply and the other must answer last_admin, got ,last_admin'
  },
  {
    name: 'write.concurrent.role-and-status-share-the-guard',
    at: { call: 2, kind: 'text' },
    message:
      'a role write and a status write that race to remove the last two admins: one must apply and the other must answer last_admin, got perturbed,last_admin'
  },
  {
    name: 'write.concurrent.role-and-status-share-the-guard',
    at: { call: 3, kind: 'null' },
    message:
      'a role write and a status write that race to remove the last two admins: one must apply and the other must answer last_admin, got ok,'
  },
  {
    name: 'write.concurrent.role-and-status-share-the-guard',
    at: { call: 3, kind: 'text' },
    message:
      'a role write and a status write that race to remove the last two admins: one must apply and the other must answer last_admin, got ok,perturbed'
  },
  {
    name: 'write.concurrent.role-and-status-share-the-guard',
    at: { call: 4, kind: 'field:items:text' },
    message: 'a role write and a status write must leave one admin'
  },
  {
    name: 'write.concurrent.one-account-demoted-twice',
    at: { call: 0, kind: 'text' },
    message:
      'two writes that expect the same role and status must not both apply: one ok and one role_changed, got not_found,not_found'
  },
  {
    name: 'write.concurrent.one-account-demoted-twice',
    at: { call: 2, kind: 'null' },
    message:
      'two writes that expect the same role and status must not both apply: one ok and one role_changed, got ,role_changed'
  },
  {
    name: 'write.concurrent.one-account-demoted-twice',
    at: { call: 2, kind: 'text' },
    message:
      'two writes that expect the same role and status must not both apply: one ok and one role_changed, got perturbed,role_changed'
  },
  {
    name: 'write.concurrent.one-account-demoted-twice',
    at: { call: 3, kind: 'null' },
    message:
      'two writes that expect the same role and status must not both apply: one ok and one role_changed, got ok,'
  },
  {
    name: 'write.concurrent.one-account-demoted-twice',
    at: { call: 3, kind: 'text' },
    message:
      'two writes that expect the same role and status must not both apply: one ok and one role_changed, got ok,perturbed'
  },
  {
    name: 'write.concurrent.one-account-blocked-twice',
    at: { call: 0, kind: 'text' },
    message:
      'two writes that expect the same role and status must not both apply: one ok and one status_changed, got not_found,not_found'
  },
  {
    name: 'write.concurrent.one-account-blocked-twice',
    at: { call: 2, kind: 'null' },
    message:
      'two writes that expect the same role and status must not both apply: one ok and one status_changed, got ,status_changed'
  },
  {
    name: 'write.concurrent.one-account-blocked-twice',
    at: { call: 2, kind: 'text' },
    message:
      'two writes that expect the same role and status must not both apply: one ok and one status_changed, got perturbed,status_changed'
  },
  {
    name: 'write.concurrent.one-account-blocked-twice',
    at: { call: 3, kind: 'null' },
    message:
      'two writes that expect the same role and status must not both apply: one ok and one status_changed, got ok,'
  },
  {
    name: 'write.concurrent.one-account-blocked-twice',
    at: { call: 3, kind: 'text' },
    message:
      'two writes that expect the same role and status must not both apply: one ok and one status_changed, got ok,perturbed'
  },
  {
    name: 'write.concurrent.one-member-promoted-twice',
    at: { call: 0, kind: 'text' },
    message:
      'two promotions that expect the same role and status must not both apply: one ok and one role_changed, got not_found,not_found'
  },
  {
    name: 'write.concurrent.one-member-promoted-twice',
    at: { call: 1, kind: 'null' },
    message:
      'two promotions that expect the same role and status must not both apply: one ok and one role_changed, got ,role_changed'
  },
  {
    name: 'write.concurrent.one-member-promoted-twice',
    at: { call: 1, kind: 'text' },
    message:
      'two promotions that expect the same role and status must not both apply: one ok and one role_changed, got perturbed,role_changed'
  },
  {
    name: 'write.concurrent.one-member-promoted-twice',
    at: { call: 2, kind: 'null' },
    message:
      'two promotions that expect the same role and status must not both apply: one ok and one role_changed, got ok,'
  },
  {
    name: 'write.concurrent.one-member-promoted-twice',
    at: { call: 2, kind: 'text' },
    message:
      'two promotions that expect the same role and status must not both apply: one ok and one role_changed, got ok,perturbed'
  },
  {
    name: 'write.concurrent.one-account-unblocked-twice',
    at: { call: 0, kind: 'text' },
    message:
      'two moves out of the blocked status that expect the same role and status must not both apply: one ok and one status_changed, got not_found,not_found'
  },
  {
    name: 'write.concurrent.one-account-unblocked-twice',
    at: { call: 1, kind: 'null' },
    message:
      'two moves out of the blocked status that expect the same role and status must not both apply: one ok and one status_changed, got ,status_changed'
  },
  {
    name: 'write.concurrent.one-account-unblocked-twice',
    at: { call: 1, kind: 'text' },
    message:
      'two moves out of the blocked status that expect the same role and status must not both apply: one ok and one status_changed, got perturbed,status_changed'
  },
  {
    name: 'write.concurrent.one-account-unblocked-twice',
    at: { call: 2, kind: 'null' },
    message:
      'two moves out of the blocked status that expect the same role and status must not both apply: one ok and one status_changed, got ok,'
  },
  {
    name: 'write.concurrent.one-account-unblocked-twice',
    at: { call: 2, kind: 'text' },
    message:
      'two moves out of the blocked status that expect the same role and status must not both apply: one ok and one status_changed, got ok,perturbed'
  },
  {
    name: 'write.concurrent.role-and-status-on-one-admin',
    at: { call: 0, kind: 'text' },
    message:
      'a role write and a status write that expect the same role and status must not both apply: the loser answers its own stale value, ok,status_changed or role_changed,ok, got not_found,not_found'
  },
  {
    name: 'write.concurrent.role-and-status-on-one-admin',
    at: { call: 2, kind: 'null' },
    message:
      'a role write and a status write that expect the same role and status must not both apply: the loser answers its own stale value, ok,status_changed or role_changed,ok, got ,status_changed'
  },
  {
    name: 'write.concurrent.role-and-status-on-one-admin',
    at: { call: 2, kind: 'text' },
    message:
      'a role write and a status write that expect the same role and status must not both apply: the loser answers its own stale value, ok,status_changed or role_changed,ok, got perturbed,status_changed'
  },
  {
    name: 'write.concurrent.role-and-status-on-one-admin',
    at: { call: 3, kind: 'null' },
    message:
      'a role write and a status write that expect the same role and status must not both apply: the loser answers its own stale value, ok,status_changed or role_changed,ok, got ok,'
  },
  {
    name: 'write.concurrent.role-and-status-on-one-admin',
    at: { call: 3, kind: 'text' },
    message:
      'a role write and a status write that expect the same role and status must not both apply: the loser answers its own stale value, ok,status_changed or role_changed,ok, got ok,perturbed'
  },
  {
    name: 'write.role.every-blocked-status',
    at: { call: 0, kind: 'text' },
    message:
      'every status in blockedStatuses is blocked, not only the first: an admin in the last one does not count as another holder'
  },
  {
    name: 'write.status.every-blocked-status',
    at: { call: 0, kind: 'text' },
    message:
      'every status in blockedStatuses is blocked, not only the first: writing the last one on the only admin must answer last_admin'
  },
  {
    name: 'write.status.every-blocked-status',
    at: { call: 3, kind: 'null' },
    message:
      'every status in blockedStatuses is blocked, not only the first: an admin in the last one does not count as another holder'
  },
  {
    name: 'write.create-concurrent-spellings',
    at: { call: 3, kind: 'field:items:text' },
    message: 'concurrent creates in different letter cases must leave one row'
  },
  {
    name: 'read.list-tie-across-pages',
    at: { call: 0, kind: 'text' },
    message: 'seed must store the createdAt it was given, or the tie is not a tie'
  },
  {
    name: 'read.list-tie-across-pages',
    at: { call: 0, kind: 'field:id:null' },
    message:
      'accounts created at one instant must each appear once, in order, when the page boundary falls inside the tie (limit 1)'
  },
  {
    name: 'read.list-tie-across-pages',
    at: { call: 10, kind: 'field:items:text' },
    message:
      'accounts created at one instant must each appear once, in order, when the page boundary falls inside the tie (limit 2)'
  },
  {
    name: 'read.list-tie-across-pages',
    at: { call: 13, kind: 'field:items:text' },
    message:
      'accounts created at one instant must each appear once, in order, when the page boundary falls inside the tie (limit 3)'
  },
  {
    name: 'read.list-safe-when-filtered',
    at: { call: 5, kind: 'text' },
    message: 'a filtered read must return the accounts that match, one page at a time'
  },
  {
    name: 'read.list-safe-when-filtered',
    at: { call: 5, kind: 'field:items:text' },
    message:
      'a listed row must carry only the safe fields of an account, not even a secret key as undefined'
  },
  {
    name: 'read.list-filter-before-limit',
    at: { call: 7, kind: 'field:items:text' },
    message:
      'a filter must apply before the page is cut: a page holds `limit` rows unless it is the last'
  },
  {
    name: 'read.list-order-and-paging',
    at: { call: 7, kind: 'field:items:text' },
    message: 'the order must be the same with a limit of 100 as with small pages'
  }
]
