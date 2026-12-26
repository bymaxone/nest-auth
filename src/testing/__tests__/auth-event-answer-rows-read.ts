/**
 * @fileoverview The failure message of each append and list kit assertion that one altered answer of a correct store reaches: a case, the repository call to alter, how, and what the case then says.
 * Spec-only data, replayed by `auth-event-conformance.answers.spec.ts`.
 *
 * @layer Testing
 */

import type { Perturbation } from './auth-event-probes'

/** A case, the answer to alter and the message that follows. */
export interface AnswerRow {
  readonly name: string
  readonly at: Perturbation
  readonly message: string
}

export const READ_ANSWERS: readonly AnswerRow[] = [
  {
    name: 'append.round-trip',
    at: { call: 1, kind: 'empty-rows' },
    message: 'an appended event must be returned'
  },
  {
    name: 'append.round-trip',
    at: { call: 1, kind: 'first:at:text' },
    message: 'at came back as "perturbed", stored as "<at>"'
  },
  {
    name: 'append.round-trip',
    at: { call: 1, kind: 'first:type:text' },
    message: 'type came back as "perturbed", stored as "login_failed"'
  },
  {
    name: 'append.round-trip',
    at: { call: 1, kind: 'first:plane:text' },
    message: 'plane came back as "perturbed", stored as "dashboard"'
  },
  {
    name: 'append.round-trip',
    at: { call: 1, kind: 'first:tenantId:text' },
    message: 'tenantId came back as "perturbed", stored as "tenant-<id>"'
  },
  {
    name: 'append.round-trip',
    at: { call: 1, kind: 'first:userId:text' },
    message: 'userId came back as "perturbed", stored as "<id>"'
  },
  {
    name: 'append.round-trip',
    at: { call: 1, kind: 'first:email:text' },
    message: 'email came back as "perturbed", stored as "<id>@conformance.test"'
  },
  {
    name: 'append.round-trip',
    at: { call: 1, kind: 'first:reason:text' },
    message: 'reason came back as "perturbed", stored as "locked_out"'
  },
  {
    name: 'append.round-trip',
    at: { call: 1, kind: 'first:ip:text' },
    message: 'ip came back as "perturbed", stored as "203.0.113.7"'
  },
  {
    name: 'append.round-trip',
    at: { call: 1, kind: 'first:userAgent:text' },
    message: 'userAgent came back as "perturbed", stored as "conformance-agent"'
  },
  {
    name: 'append.round-trip',
    at: { call: 1, kind: 'first:sessionFamily:text' },
    message: 'sessionFamily came back as "perturbed", stored as "<id>"'
  },
  {
    name: 'append.round-trip',
    at: { call: 1, kind: 'first:via:text' },
    message: 'via came back as "perturbed", stored as "mfa"'
  },
  {
    name: 'append.nulls-kept',
    at: { call: 1, kind: 'empty-rows' },
    message: 'an event with nulls must be returned'
  },
  {
    name: 'append.nulls-kept',
    at: { call: 1, kind: 'first:userId:text' },
    message: 'userId came back as "perturbed", stored as null'
  },
  {
    name: 'append.nulls-kept',
    at: { call: 1, kind: 'first:email:text' },
    message: 'email came back as "perturbed", stored as null'
  },
  {
    name: 'append.nulls-kept',
    at: { call: 1, kind: 'first:reason:text' },
    message: 'reason came back as "perturbed", stored as null'
  },
  {
    name: 'append.nulls-kept',
    at: { call: 1, kind: 'first:sessionFamily:text' },
    message: 'sessionFamily came back as "perturbed", stored as null'
  },
  {
    name: 'append.nulls-kept',
    at: { call: 1, kind: 'first:via:text' },
    message: 'via came back as "perturbed", stored as null'
  },
  {
    name: 'append.platform-row',
    at: { call: 1, kind: 'empty-rows' },
    message: 'an event of the platform plane must be returned'
  },
  {
    name: 'append.platform-row',
    at: { call: 1, kind: 'first:plane:text' },
    message: 'plane came back as "perturbed", stored as "platform"'
  },
  {
    name: 'append.platform-row',
    at: { call: 1, kind: 'first:tenantId:text' },
    message: 'tenantId came back as "perturbed", stored as ""'
  },
  {
    name: 'append.text-verbatim',
    at: { call: 3, kind: 'empty-rows' },
    message: 'an event must be returned'
  },
  {
    name: 'append.text-verbatim',
    at: { call: 3, kind: 'first:email:text' },
    message: 'email came back as "perturbed", stored as "<id>@conformance.test"'
  },
  {
    name: 'append.text-verbatim',
    at: { call: 3, kind: 'first:ip:text' },
    message: 'ip came back as "perturbed", stored as "unknown"'
  },
  {
    name: 'append.text-verbatim',
    at: { call: 3, kind: 'first:userAgent:text' },
    message: 'userAgent came back as "perturbed", stored as ""'
  },
  {
    name: 'append.copy-in',
    at: { call: 1, kind: 'empty-rows' },
    message: 'an appended event must be returned'
  },
  {
    name: 'append.copy-in',
    at: { call: 1, kind: 'first:type:text' },
    message: 'type came back as "perturbed", stored as "register"'
  },
  {
    name: 'append.copy-in',
    at: { call: 1, kind: 'first:userAgent:text' },
    message: 'userAgent came back as "perturbed", stored as "conformance-agent"'
  },
  {
    name: 'append.every-type',
    at: { call: 32, kind: 'empty-rows' },
    message: 'a login event must be returned'
  },
  {
    name: 'append.every-type',
    at: { call: 32, kind: 'drop-first' },
    message: 'a unlock event must be returned'
  },
  {
    name: 'append.every-type',
    at: { call: 32, kind: 'first:type:text' },
    message: 'type came back as "perturbed", stored as "unlock"'
  },
  {
    name: 'append.every-type',
    at: { call: 32, kind: 'first:reason:text' },
    message: 'reason came back as "perturbed", stored as null'
  },
  {
    name: 'append.concurrent',
    at: { call: 25, kind: 'empty-rows' },
    message: 'an event appended together with others must be returned'
  },
  {
    name: 'append.concurrent',
    at: { call: 25, kind: 'dup-rows' },
    message: '25 appends must leave 25 rows'
  },
  {
    name: 'list.scope.tenant-isolation',
    at: { call: 2, kind: 'empty-rows' },
    message: 'a read of one tenant returns that tenant only: expected 1 rows, got 0'
  },
  {
    name: 'list.scope.platform-tenant-is-a-tenant',
    at: { call: 2, kind: 'empty-rows' },
    message: 'the platform event of a read of the empty tenant must be returned'
  },
  {
    name: 'list.scope.platform-tenant-is-a-tenant',
    at: { call: 2, kind: 'extra' },
    message: 'the empty tenant names the platform plane, never an absent tenant'
  },
  {
    name: 'list.scope.tenant-excludes-platform',
    at: { call: 2, kind: 'empty-rows' },
    message: 'a read of a tenant returns that tenant only: expected 1 rows, got 0'
  },
  {
    name: 'list.scope.tenant-ids',
    at: { call: 4, kind: 'empty-rows' },
    message: 'a read of two tenants returns those two only: expected 2 rows, got 0'
  },
  {
    name: 'list.scope.tenant-ids',
    at: { call: 5, kind: 'empty-rows' },
    message: 'the platform event of a read that lists the empty tenant must be returned'
  },
  {
    name: 'list.scope.tenant-ids',
    at: { call: 5, kind: 'drop-last' },
    message: 'the event of the listed tenant must be returned'
  },
  {
    name: 'list.scope.tenant-ids',
    at: { call: 5, kind: 'extra' },
    message: 'a read that lists two tenants returns no third'
  },
  {
    name: 'list.scope.fifty-tenants',
    at: { call: 50, kind: 'empty-rows' },
    message: 'a read of fifty tenants: expected 50 rows, got 0'
  },
  {
    name: 'list.scope.unscoped-spans-everything',
    at: { call: 3, kind: 'empty-rows' },
    message: 'an event of tenant "tenant-<id>" must be returned'
  },
  {
    name: 'list.scope.unscoped-spans-everything',
    at: { call: 3, kind: 'drop-first' },
    message: 'an event of tenant "" must be returned'
  },
  {
    name: 'list.scope.plane',
    at: { call: 2, kind: 'empty-rows' },
    message: 'the platform event of a platform read must be returned'
  },
  {
    name: 'list.scope.plane',
    at: { call: 2, kind: 'extra' },
    message: 'a read of the platform plane returns no dashboard event'
  },
  {
    name: 'list.scope.plane',
    at: { call: 3, kind: 'empty-rows' },
    message: 'the dashboard event of a dashboard read must be returned'
  },
  {
    name: 'list.scope.plane',
    at: { call: 3, kind: 'extra' },
    message: 'a read of the dashboard plane returns no platform event'
  },
  {
    name: 'list.scope.plane-and-tenant',
    at: { call: 2, kind: 'extra' },
    message: 'the empty tenant holds no dashboard event'
  },
  {
    name: 'list.scope.plane-and-tenant',
    at: { call: 3, kind: 'extra' },
    message: 'a tenant holds no platform event'
  },
  {
    name: 'list.filter.types',
    at: { call: 3, kind: 'empty-rows' },
    message: 'a read of two types returns both and no other: expected 2 rows, got 0'
  },
  {
    name: 'list.filter.types',
    at: { call: 4, kind: 'empty-rows' },
    message: 'a read of one type: expected 1 rows, got 0'
  },
  {
    name: 'list.filter.reasons',
    at: { call: 4, kind: 'empty-rows' },
    message:
      'a reason matches the reason of a row, never its type or a null reason: expected 1 rows, got 0'
  },
  {
    name: 'list.filter.reasons',
    at: { call: 5, kind: 'empty-rows' },
    message: 'a read of two reasons returns both and no other: expected 2 rows, got 0'
  },
  {
    name: 'list.filter.types-and-reasons',
    at: { call: 3, kind: 'empty-rows' },
    message: 'a type and a reason apply together: expected 1 rows, got 0'
  },
  {
    name: 'list.filter.user-id',
    at: { call: 3, kind: 'empty-rows' },
    message: 'a read of one account: expected 1 rows, got 0'
  },
  {
    name: 'list.filter.user-id',
    at: { call: 4, kind: 'empty-rows' },
    message: 'a read of a similar account: expected 1 rows, got 0'
  },
  {
    name: 'list.filter.email',
    at: { call: 6, kind: 'empty-rows' },
    message:
      'an address is compared exactly, letter case and `%` and `_` included: expected 1 rows, got 0'
  },
  {
    name: 'list.filter.email',
    at: { call: 7, kind: 'empty-rows' },
    message: 'an address in lower case: expected 1 rows, got 0'
  },
  {
    name: 'list.filter.email',
    at: { call: 8, kind: 'empty-rows' },
    message: 'a `.` in an address is a character, not a pattern: expected 1 rows, got 0'
  },
  {
    name: 'list.filter.email',
    at: { call: 9, kind: 'extra' },
    message: 'a `%` is not a pattern: expected 0 rows, got 1'
  },
  {
    name: 'list.filter.ip',
    at: { call: 6, kind: 'empty-rows' },
    message: 'a read of the address "203.0.113.1" returns that address only: expected 1 rows, got 0'
  },
  {
    name: 'list.filter.ip',
    at: { call: 7, kind: 'empty-rows' },
    message:
      'a read of the address "203.0.113.10" returns that address only: expected 1 rows, got 0'
  },
  {
    name: 'list.filter.ip',
    at: { call: 8, kind: 'empty-rows' },
    message: 'a read of the address "203.0.113.x" returns that address only: expected 1 rows, got 0'
  },
  {
    name: 'list.filter.ip',
    at: { call: 9, kind: 'empty-rows' },
    message: 'a read of the address "FE80::ABCD" returns that address only: expected 1 rows, got 0'
  },
  {
    name: 'list.filter.ip',
    at: { call: 10, kind: 'empty-rows' },
    message: 'a read of the address "fe80::abcd" returns that address only: expected 1 rows, got 0'
  },
  {
    name: 'list.filter.ip',
    at: { call: 11, kind: 'empty-rows' },
    message: 'a read of the address "unknown" returns that address only: expected 1 rows, got 0'
  },
  {
    name: 'list.filter.session-family',
    at: { call: 3, kind: 'empty-rows' },
    message: 'a read of one family: expected 1 rows, got 0'
  },
  {
    name: 'list.filter.session-family',
    at: { call: 4, kind: 'empty-rows' },
    message: 'a read of a similar family: expected 1 rows, got 0'
  },
  {
    name: 'list.filter.combined',
    at: { call: 4, kind: 'empty-rows' },
    message: 'every given filter applies: expected 1 rows, got 0'
  },
  {
    name: 'list.filter.absent-means-all',
    at: { call: 2, kind: 'empty-rows' },
    message: 'a read with no filter returns every row, null fields included: expected 2 rows, got 0'
  },
  {
    name: 'list.filter.before-limit',
    at: { call: 6, kind: 'empty-rows' },
    message: 'the one row of the type, though newer rows of other types exist must be returned'
  },
  {
    name: 'list.filter.before-limit',
    at: { call: 6, kind: 'dup-rows' },
    message: 'a page of limit 1 holds one row'
  },
  {
    name: 'list.window.from-inclusive',
    at: { call: 3, kind: 'empty-rows' },
    message: 'an event at the instant `from` is inside the window: expected 2 rows, got 0'
  },
  {
    name: 'list.window.to-exclusive',
    at: { call: 2, kind: 'empty-rows' },
    message: 'an event at the instant `to` is outside the window: expected 1 rows, got 0'
  },
  {
    name: 'list.window.millisecond-precision',
    at: { call: 3, kind: 'empty-rows' },
    message: 'events a millisecond apart are told apart: expected 1 rows, got 0'
  },
  {
    name: 'list.order.newest-first',
    at: { call: 3, kind: 'empty-rows' },
    message: 'events appended out of order come back newest first: expected 3 rows in order, got 0'
  },
  {
    name: 'list.page.limit',
    at: { call: 5, kind: 'empty-rows' },
    message: 'a page of limit 2 is full'
  },
  {
    name: 'list.page.limit',
    at: { call: 6, kind: 'empty-rows' },
    message: 'a page of limit 1 is full'
  },
  {
    name: 'list.page.limit',
    at: { call: 7, kind: 'empty-rows' },
    message: 'a page over every row holds all'
  },
  {
    name: 'list.page.last-page-has-no-cursor',
    at: { call: 4, kind: 'field:nextCursor:text' },
    message: 'a page that holds the final row has no cursor'
  },
  {
    name: 'list.page.last-page-has-no-cursor',
    at: { call: 5, kind: 'field:nextCursor:null' },
    message: 'the last page holds the final rows and no cursor, and no empty page follows'
  },
  {
    name: 'list.page.every-row-once',
    at: { call: 7, kind: 'empty-rows' },
    message:
      'pages of 2 give every row once, in the order of one large page: expected 7 rows in order, got 5, the first difference at 0'
  },
  {
    name: 'list.page.empty',
    at: { call: 0, kind: 'field:nextCursor:text' },
    message: 'a window with no event answers an empty page and no cursor'
  },
  {
    name: 'list.page.ties-across-pages',
    at: { call: 5, kind: 'empty-rows' },
    message: 'rows that share an instant and straddle a page are neither dropped nor repeated'
  },
  {
    name: 'list.page.tie-order-deterministic',
    at: { call: 6, kind: 'empty-rows' },
    message: 'rows that share an instant keep one order, with pages of 1'
  },
  {
    name: 'list.page.tie-order-deterministic',
    at: { call: 13, kind: 'empty-rows' },
    message: 'rows that share an instant keep one order, with pages of 2'
  },
  {
    name: 'list.page.tie-order-deterministic',
    at: { call: 16, kind: 'empty-rows' },
    message: 'rows that share an instant keep one order, with pages of 3'
  },
  {
    name: 'list.page.tie-order-deterministic',
    at: { call: 18, kind: 'empty-rows' },
    message: 'rows that share an instant keep one order, with pages of 6'
  },
  {
    name: 'list.page.cursor-survives-append',
    at: { call: 6, kind: 'field:nextCursor:null' },
    message:
      'events appended after a page change nothing in the rest of its stream: expected 4 rows in order, got 8, the first difference at 0'
  },
  {
    name: 'list.page.cursor-survives-purge',
    at: { call: 5, kind: 'field:nextCursor:null' },
    message:
      'a purge of the row a cursor points at loses nothing of the rest: expected 2 rows in order, got 3, the first difference at 0'
  },
  {
    name: 'list.page.cursor-small',
    at: { call: 2, kind: 'field:nextCursor:null' },
    message: 'a cursor is not empty and has at most 1,024 characters, whatever the read asked for'
  },
  {
    name: 'list.row-shape',
    at: { call: 1, kind: 'empty-rows' },
    message: 'a returned row has the twelve fields of an event and no other, none undefined'
  },
  {
    name: 'list.copy-out',
    at: { call: 2, kind: 'empty-rows' },
    message: 'changing a row or the array a read returned changes nothing stored'
  },
  {
    name: 'list.signal-accepted',
    at: { call: 1, kind: 'empty-rows' },
    message:
      'a read given a signal that is not aborted reads as without one: expected 1 rows in order, got 0'
  }
]
