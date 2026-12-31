/**
 * @fileoverview The failure message of each purge and count kit assertion that one altered answer of a correct store reaches: a case, the repository call to alter, how, and what the case then says.
 * Spec-only data, replayed by `auth-event-conformance.answers.spec.ts`.
 *
 * @layer Testing
 */

import type { AnswerRow } from './auth-event-answer-rows-read'

/** The count cases' failure messages, one per altered answer. */
export const COUNT_ANSWERS: readonly AnswerRow[] = [
  {
    name: 'purge.older-than-before-only',
    at: { call: 3, kind: 'null' },
    message: 'a purge deletes only what is older than `before`, it reported null'
  },
  {
    name: 'purge.older-than-before-only',
    at: { call: 4, kind: 'empty-rows' },
    message: 'an event at `before` stays, and <id> goes: expected 2 rows, got 0'
  },
  {
    name: 'purge.returns-deleted-count',
    at: { call: 5, kind: 'null' },
    message: 'a purge reports the rows it deleted: reported null, 2 rows left of 2'
  },
  {
    name: 'purge.returns-deleted-count',
    at: { call: 5, kind: 'num' },
    message: 'a purge reports the rows it deleted: reported 4, 2 rows left of 2'
  },
  {
    name: 'purge.returns-deleted-count',
    at: { call: 6, kind: 'empty-rows' },
    message: 'a purge reports the rows it deleted: reported 3, 0 rows left of 2'
  },
  {
    name: 'purge.returns-deleted-count',
    at: { call: 6, kind: 'dup-rows' },
    message: 'a purge reports the rows it deleted: reported 3, 3 rows left of 2'
  },
  {
    name: 'purge.returns-deleted-count',
    at: { call: 6, kind: 'drop-first' },
    message: 'a purge reports the rows it deleted: reported 3, 1 rows left of 2'
  },
  {
    name: 'purge.returns-deleted-count',
    at: { call: 6, kind: 'field:nextCursor:text' },
    message: 'a purge reports the rows it deleted: reported 3, 4 rows left of 2'
  },
  {
    name: 'purge.empty',
    at: { call: 0, kind: 'null' },
    message: 'a purge that finds nothing reports 0, it reported null'
  },
  {
    name: 'purge.empty',
    at: { call: 0, kind: 'num' },
    message: 'a purge that finds nothing reports 0, it reported 1'
  },
  {
    name: 'purge.reads-agree',
    at: { call: 3, kind: 'empty-rows' },
    message: 'counts reflect a purge: one event is left'
  },
  {
    name: 'purge.limit',
    at: { call: 5, kind: 'null' },
    message: 'a bounded purge deletes at most `limit` rows: reported null, 3 left, then 2,1,0'
  },
  {
    name: 'purge.limit',
    at: { call: 5, kind: 'num' },
    message: 'a bounded purge deletes at most `limit` rows: reported 3, 3 left, then 2,1,0'
  },
  {
    name: 'purge.limit',
    at: { call: 6, kind: 'empty-rows' },
    message: 'a bounded purge deletes at most `limit` rows: reported 2, 0 left, then 2,1,0'
  },
  {
    name: 'purge.limit',
    at: { call: 6, kind: 'dup-rows' },
    message: 'a bounded purge deletes at most `limit` rows: reported 2, 4 left, then 2,1,0'
  },
  {
    name: 'purge.limit',
    at: { call: 6, kind: 'drop-first' },
    message: 'a bounded purge deletes at most `limit` rows: reported 2, 2 left, then 2,1,0'
  },
  {
    name: 'purge.limit',
    at: { call: 6, kind: 'only-extra' },
    message: 'a bounded purge deletes at most `limit` rows: reported 2, 1 left, then 2,1,0'
  },
  {
    name: 'purge.limit',
    at: { call: 6, kind: 'field:nextCursor:text' },
    message: 'a bounded purge deletes at most `limit` rows: reported 2, 6 left, then 2,1,0'
  },
  {
    name: 'purge.limit',
    at: { call: 7, kind: 'null' },
    message: 'a bounded purge deletes at most `limit` rows: reported 2, 3 left, then ,1,0'
  },
  {
    name: 'purge.limit',
    at: { call: 7, kind: 'num' },
    message: 'a bounded purge deletes at most `limit` rows: reported 2, 3 left, then 3,1,0'
  },
  {
    name: 'purge.limit',
    at: { call: 8, kind: 'null' },
    message: 'a bounded purge deletes at most `limit` rows: reported 2, 3 left, then 2,,0'
  },
  {
    name: 'purge.limit',
    at: { call: 8, kind: 'num' },
    message: 'a bounded purge deletes at most `limit` rows: reported 2, 3 left, then 2,2,0'
  },
  {
    name: 'purge.limit',
    at: { call: 9, kind: 'null' },
    message: 'a bounded purge deletes at most `limit` rows: reported 2, 3 left, then 2,1,'
  },
  {
    name: 'purge.limit',
    at: { call: 9, kind: 'num' },
    message: 'a bounded purge deletes at most `limit` rows: reported 2, 3 left, then 2,1,1'
  },
  {
    name: 'purge.limit-keeps-newer',
    at: { call: 6, kind: 'empty-rows' },
    message: 'a bounded purge never deletes an event at or after `before`: expected 3 rows, got 0'
  },
  {
    name: 'purge.tenant-scope',
    at: { call: 2, kind: 'null' },
    message: 'a purge of one tenant deletes only its rows, it reported null'
  },
  {
    name: 'purge.tenant-scope',
    at: { call: 2, kind: 'num' },
    message: 'a purge of one tenant deletes only its rows, it reported 2'
  },
  {
    name: 'purge.tenant-scope',
    at: { call: 3, kind: 'empty-rows' },
    message: 'the rows of another tenant stay: expected 1 rows, got 0'
  },
  {
    name: 'purge.platform-scope',
    at: { call: 3, kind: 'empty-rows' },
    message: 'a purge of the empty tenant deletes platform events only: expected 1 rows, got 0'
  },
  {
    name: 'purge.platform-scope',
    at: { call: 4, kind: 'extra' },
    message:
      'a purge of the empty tenant deletes the platform events older than `before`: expected 0 rows, got 1'
  },
  {
    name: 'purge.unscoped-all-tenants',
    at: { call: 3, kind: 'null' },
    message: 'a purge with no tenant deletes every tenant and the platform: reported null, 0 left'
  },
  {
    name: 'purge.unscoped-all-tenants',
    at: { call: 3, kind: 'num' },
    message: 'a purge with no tenant deletes every tenant and the platform: reported 4, 0 left'
  },
  {
    name: 'purge.unscoped-all-tenants',
    at: { call: 4, kind: 'extra' },
    message: 'a purge with no tenant deletes every tenant and the platform: reported 3, 1 left'
  },
  {
    name: 'count-reason.groups',
    at: { call: 6, kind: 'empty-rows' },
    message:
      'a count has one row for each type and reason: expected login_failed|invalid_credentials|2 login_failed|locked_out|1 sessions_revoked|logout|3, got '
  },
  {
    name: 'count-reason.null-reason',
    at: { call: 2, kind: 'empty-rows' },
    message: 'a type that carries no reason counts under a null reason: expected login|null|2, got '
  },
  {
    name: 'count-reason.plane-is-not-a-group',
    at: { call: 2, kind: 'empty-rows' },
    message:
      'the plane of an event is not a group of a count: expected login_failed|locked_out|2, got '
  },
  {
    name: 'count-reason.empty',
    at: { call: 0, kind: 'null' },
    message: 'a count of nothing is an empty list, with no row of zero'
  },
  {
    name: 'count-reason.exact-beyond-a-page',
    at: { call: 250, kind: 'empty-rows' },
    message:
      'a count is exact beyond the size of a page: expected login_failed|invalid_credentials|250, got '
  },
  {
    name: 'count-reason.window',
    at: { call: 4, kind: 'empty-rows' },
    message: 'a count takes `from` and leaves `to`: expected login|null|2, got '
  },
  {
    name: 'count-reason.types',
    at: { call: 3, kind: 'empty-rows' },
    message:
      'a count restricted to types counts those types: expected sessions_revoked|logout|1, got '
  },
  {
    name: 'count-reason.types',
    at: { call: 4, kind: 'empty-rows' },
    message:
      'a count with no types counts every type: expected login|null|2 sessions_revoked|logout|1, got '
  },
  {
    name: 'count-reason.scope',
    at: { call: 4, kind: 'empty-rows' },
    message: 'a tenant counts its own events: expected login|null|2, got '
  },
  {
    name: 'count-reason.scope',
    at: { call: 5, kind: 'empty-rows' },
    message: 'the empty tenant is the platform: expected login|null|1, got '
  },
  {
    name: 'count-reason.scope',
    at: { call: 6, kind: 'empty-rows' },
    message: 'tenants add up: expected login|null|3, got '
  },
  {
    name: 'count-reason.scope',
    at: { call: 7, kind: 'empty-rows' },
    message: 'a count with no tenant reads every tenant and the platform'
  },
  {
    name: 'count-ip.groups-by-stored-address',
    at: { call: 6, kind: 'empty-rows' },
    message:
      'a count has one row for each stored address: expected 2001:DB8::A|1|1 2001:db8::a|1|1 203.0.113.7|2|2 203.0.113.8|1|1 unknown|1|1, got '
  },
  {
    name: 'count-ip.busiest-first',
    at: { call: 6, kind: 'empty-rows' },
    message:
      'the busiest address comes first: expected 203.0.113.2|3|3 203.0.113.3|2|2 203.0.113.1|1|1, got '
  },
  {
    name: 'count-ip.top-n',
    at: { call: 15, kind: 'empty-rows' },
    message:
      'a count keeps the `topN` busiest addresses: expected 203.0.113.10|5|5 203.0.113.11|4|4 203.0.113.12|3|3, got '
  },
  {
    name: 'count-ip.top-n-one',
    at: { call: 3, kind: 'empty-rows' },
    message: 'a `topN` of 1 gives the busiest address alone: expected 203.0.113.2|2|2, got '
  },
  {
    name: 'count-ip.empty',
    at: { call: 0, kind: 'null' },
    message: 'a count of nothing is an empty list'
  },
  {
    name: 'count-ip.exact-beyond-a-page',
    at: { call: 250, kind: 'empty-rows' },
    message: 'a count is exact beyond the size of a page: expected 203.0.113.7|250|250, got '
  },
  {
    name: 'count-ip.distinct-users',
    at: { call: 5, kind: 'empty-rows' },
    message:
      'a repeated account counts once and an event with no account counts for none: expected 203.0.113.7|5|2, got '
  },
  {
    name: 'count-ip.distinct-per-address',
    at: { call: 3, kind: 'empty-rows' },
    message:
      'the accounts of an address are counted for that address: expected 203.0.113.7|2|2 203.0.113.8|1|1, got '
  },
  {
    name: 'count-ip.same-id-in-two-tenants',
    at: { call: 3, kind: 'empty-rows' },
    message:
      'one id in two tenants is two accounts, and its repeated events count once: expected conformance-<id>|3|2, got '
  },
  {
    name: 'count-ip.same-id-on-two-planes',
    at: { call: 3, kind: 'empty-rows' },
    message:
      'one id on the dashboard plane and on the platform plane is two accounts: expected conformance-<id>|3|2, got '
  },
  {
    name: 'count-ip.window',
    at: { call: 4, kind: 'empty-rows' },
    message: 'a count takes `from` and leaves `to`: expected 203.0.113.7|2|2, got '
  },
  {
    name: 'count-ip.types',
    at: { call: 3, kind: 'empty-rows' },
    message: 'a count restricted to types counts those types: expected 203.0.113.8|1|1, got '
  },
  {
    name: 'count-ip.types',
    at: { call: 4, kind: 'empty-rows' },
    message:
      'a count with no types counts every type: expected 203.0.113.7|2|2 203.0.113.8|1|1, got '
  },
  {
    name: 'count-ip.scope',
    at: { call: 4, kind: 'empty-rows' },
    message: 'a tenant counts its own events: expected 203.0.113.7|2|2, got '
  },
  {
    name: 'count-ip.scope',
    at: { call: 5, kind: 'empty-rows' },
    message: 'the empty tenant is the platform: expected 203.0.113.9|1|0, got '
  },
  {
    name: 'count-ip.scope',
    at: { call: 6, kind: 'empty-rows' },
    message: 'tenants add up: expected 203.0.113.7|2|2 203.0.113.8|1|1, got '
  },
  {
    name: 'count-ip.scope',
    at: { call: 7, kind: 'empty-rows' },
    message: 'a count with no tenant reads every tenant and the platform'
  }
]
