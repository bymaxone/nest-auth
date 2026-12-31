/**
 * @fileoverview The failure messages of the paging, purge and count cases: what each case says under each wrong store of the
 * matrix, with the ids and instants a run draws replaced by tokens. Spec-only; read by the messages
 * spec.
 *
 * @layer Testing
 */

import type { MessageRow } from './auth-event-message-rows-read'

/** The paging cases' failure messages, one per broken store. */
export const PAGE_MESSAGES: MessageRow[] = [
  {
    defects: ['dropsVia'],
    name: 'list.page.cursor-small',
    message: 'a cursor is not empty and has at most 1,024 characters, whatever the read asked for'
  },
  {
    defects: ['nullAsEmpty'],
    name: 'count-reason.null-reason',
    message:
      'a type that carries no reason counts under a null reason: expected login|null|2, got login||2'
  },
  {
    defects: ['nullAsEmpty'],
    name: 'count-reason.window',
    message: 'a count takes `from` and leaves `to`: expected login|null|2, got login||2'
  },
  {
    defects: ['nullAsEmpty'],
    name: 'count-reason.types',
    message:
      'a count with no types counts every type: expected login|null|2 sessions_revoked|logout|1, got login||2 sessions_revoked|logout|1'
  },
  {
    defects: ['nullAsEmpty'],
    name: 'count-reason.scope',
    message: 'a tenant counts its own events: expected login|null|2, got login||2'
  },
  {
    defects: ['nullAsEmpty'],
    name: 'count-ip.distinct-users',
    message:
      'a repeated account counts once and an event with no account counts for none: expected 203.0.113.7|5|2, got 203.0.113.7|5|3'
  },
  {
    defects: ['nullAsEmpty'],
    name: 'count-ip.scope',
    message: 'the empty tenant is the platform: expected 203.0.113.9|1|0, got 203.0.113.9|1|1'
  },
  {
    defects: ['platformTenantMangled'],
    name: 'count-reason.plane-is-not-a-group',
    message:
      'the plane of an event is not a group of a count: expected login_failed|locked_out|2, got login_failed|locked_out|1'
  },
  {
    defects: ['platformTenantMangled'],
    name: 'count-reason.scope',
    message: 'the empty tenant is the platform: expected login|null|1, got '
  },
  {
    defects: ['platformTenantMangled'],
    name: 'count-ip.scope',
    message: 'the empty tenant is the platform: expected 203.0.113.9|1|0, got '
  },
  {
    defects: ['lowercasesIp'],
    name: 'count-ip.groups-by-stored-address',
    message:
      'a count has one row for each stored address: expected 2001:DB8::A|1|1 2001:db8::a|1|1 203.0.113.7|2|2 203.0.113.8|1|1 unknown|1|1, got 2001:db8::a|2|2 203.0.113.7|2|2 203.0.113.8|1|1 unknown|1|1'
  },
  {
    defects: ['firstTenantIdOnly'],
    name: 'list.page.cursor-survives-purge',
    message: 'a page that is not the last has a cursor'
  },
  {
    defects: ['oldestFirst'],
    name: 'list.order.newest-first',
    message:
      'events appended out of order come back newest first: expected 3 rows in order, got 3, the first difference at 0'
  },
  {
    defects: ['oldestFirst'],
    name: 'list.page.every-row-once',
    message:
      'pages of 2 give every row once, in the order of one large page: expected 7 rows in order, got 7, the first difference at 0'
  },
  {
    defects: ['oldestFirst'],
    name: 'list.page.cursor-survives-append',
    message:
      'events appended after a page change nothing in the rest of its stream: expected 4 rows in order, got 4, the first difference at 0'
  },
  {
    defects: ['oldestFirst'],
    name: 'list.page.cursor-survives-purge',
    message:
      'a purge of the row a cursor points at loses nothing of the rest: expected 2 rows in order, got 2, the first difference at 0'
  },
  { defects: ['ignoresLimit'], name: 'list.page.limit', message: 'a page of limit 2 is full' },
  {
    defects: ['ignoresLimit'],
    name: 'list.page.last-page-has-no-cursor',
    message: 'a page that is not the last has a cursor'
  },
  {
    defects: ['ignoresLimit'],
    name: 'list.page.cursor-survives-append',
    message: 'a page that is not the last has a cursor'
  },
  {
    defects: ['ignoresLimit'],
    name: 'list.page.cursor-survives-purge',
    message: 'a page that is not the last has a cursor'
  },
  {
    defects: ['ignoresLimit'],
    name: 'list.page.cursor-small',
    message: 'a cursor is not empty and has at most 1,024 characters, whatever the read asked for'
  },
  {
    defects: ['cursorWhenFull'],
    name: 'list.page.last-page-has-no-cursor',
    message: 'a page that holds the final row has no cursor'
  },
  {
    defects: ['skipsRowPerPage'],
    name: 'list.page.last-page-has-no-cursor',
    message: 'the last page holds the final rows and no cursor, and no empty page follows'
  },
  {
    defects: ['skipsRowPerPage'],
    name: 'list.page.every-row-once',
    message:
      'pages of 2 give every row once, in the order of one large page: expected 7 rows in order, got 5, the first difference at 2'
  },
  {
    defects: ['skipsRowPerPage'],
    name: 'list.page.ties-across-pages',
    message: 'rows that share an instant and straddle a page are neither dropped nor repeated'
  },
  {
    defects: ['skipsRowPerPage'],
    name: 'list.page.tie-order-deterministic',
    message: 'rows that share an instant keep one order, with pages of 1'
  },
  {
    defects: ['skipsRowPerPage'],
    name: 'list.page.cursor-survives-append',
    message:
      'events appended after a page change nothing in the rest of its stream: expected 4 rows in order, got 5, the first difference at 0'
  },
  {
    defects: ['skipsRowPerPage'],
    name: 'list.page.cursor-survives-purge',
    message:
      'a purge of the row a cursor points at loses nothing of the rest: expected 2 rows in order, got 0'
  },
  {
    defects: ['skipsRowPerPage'],
    name: 'list.page.cursor-small',
    message: 'a cursor is not empty and has at most 1,024 characters, whatever the read asked for'
  },
  {
    defects: ['cursorOnInstantOnly'],
    name: 'list.page.ties-across-pages',
    message: 'rows that share an instant and straddle a page are neither dropped nor repeated'
  },
  {
    defects: ['cursorOnInstantOnly'],
    name: 'list.page.tie-order-deterministic',
    message: 'rows that share an instant keep one order, with pages of 1'
  },
  {
    defects: ['unorderedTies'],
    name: 'list.page.tie-order-deterministic',
    message: 'rows that share an instant keep one order, with pages of 1'
  },
  {
    defects: ['unorderedTies'],
    name: 'list.page.cursor-survives-purge',
    message:
      'a purge of the row a cursor points at loses nothing of the rest: expected 2 rows in order, got 3, the first difference at 0'
  },
  {
    defects: ['offsetCursor'],
    name: 'list.page.cursor-survives-append',
    message:
      'events appended after a page change nothing in the rest of its stream: expected 4 rows in order, got 6, the first difference at 0'
  },
  {
    defects: ['offsetCursor'],
    name: 'list.page.cursor-survives-purge',
    message:
      'a purge of the row a cursor points at loses nothing of the rest: expected 2 rows in order, got 1, the first difference at 0'
  },
  {
    defects: ['cursorNamesRowId'],
    name: 'list.page.cursor-survives-purge',
    message:
      'a purge of the row a cursor points at loses nothing of the rest: expected 2 rows in order, got 3, the first difference at 0'
  },
  {
    defects: ['cursorEmbedsQuery'],
    name: 'list.page.cursor-small',
    message: 'a cursor is not empty and has at most 1,024 characters, whatever the read asked for'
  },
  {
    defects: ['emptyPageCursor'],
    name: 'list.page.empty',
    message: 'a window with no event answers an empty page and no cursor'
  },
  {
    defects: ['emptyPageCursor'],
    name: 'purge.platform-scope',
    message: 'the cursor did not end within 200 pages'
  },
  {
    defects: ['emptyPageCursor'],
    name: 'purge.unscoped-all-tenants',
    message: 'the cursor did not end within 200 pages'
  },
  {
    defects: ['rawRows'],
    name: 'list.row-shape',
    message: 'a returned row has the twelve fields of an event and no other, none undefined'
  },
  {
    defects: ['returnsOwnObjects'],
    name: 'list.copy-out',
    message: 'changing a row or the array a read returned changes nothing stored'
  },
  { defects: ['refusesSignal'], name: 'list.signal-accepted', message: 'not a filter' },
  {
    defects: ['purgeInclusive'],
    name: 'purge.older-than-before-only',
    message: 'a purge deletes only what is older than `before`, it reported 2'
  },
  {
    defects: ['purgeInclusive'],
    name: 'purge.reads-agree',
    message: 'counts reflect a purge: one event is left'
  },
  {
    defects: ['purgeReturnsLimit'],
    name: 'purge.older-than-before-only',
    message: 'a purge deletes only what is older than `before`, it reported 100'
  },
  {
    defects: ['purgeReturnsLimit'],
    name: 'purge.returns-deleted-count',
    message: 'a purge reports the rows it deleted: reported 100, 2 rows left of 2'
  },
  {
    defects: ['purgeReturnsLimit'],
    name: 'purge.limit',
    message: 'a bounded purge deletes at most `limit` rows: reported 2, 3 left, then 2,2,0'
  },
  {
    defects: ['purgeReturnsLimit'],
    name: 'purge.tenant-scope',
    message: 'a purge of one tenant deletes only its rows, it reported 100'
  },
  {
    defects: ['purgeReturnsLimit'],
    name: 'purge.unscoped-all-tenants',
    message: 'a purge with no tenant deletes every tenant and the platform: reported 100, 0 left'
  },
  {
    defects: ['purgeIgnoresLimit'],
    name: 'purge.limit',
    message: 'a bounded purge deletes at most `limit` rows: reported 5, 0 left, then 0,0,0'
  },
  {
    defects: ['purgeLimitIgnoresBefore'],
    name: 'purge.older-than-before-only',
    message: 'a purge deletes only what is older than `before`, it reported 3'
  },
  {
    defects: ['purgeLimitIgnoresBefore'],
    name: 'purge.returns-deleted-count',
    message: 'a purge reports the rows it deleted: reported 5, 0 rows left of 2'
  },
  {
    defects: ['purgeLimitIgnoresBefore'],
    name: 'purge.reads-agree',
    message: 'counts reflect a purge: one event is left'
  },
  {
    defects: ['purgeLimitIgnoresBefore'],
    name: 'purge.limit-keeps-newer',
    message: 'a bounded purge never deletes an event at or after `before`: expected 3 rows, got 2'
  },
  {
    defects: ['purgeIgnoresTenant'],
    name: 'list.page.cursor-survives-purge',
    message:
      'a purge of the row a cursor points at loses nothing of the rest: expected 2 rows in order, got 0'
  },
  {
    defects: ['purgeIgnoresTenant'],
    name: 'purge.tenant-scope',
    message: 'a purge of one tenant deletes only its rows, it reported 2'
  },
  {
    defects: ['purgeIgnoresTenant'],
    name: 'purge.platform-scope',
    message: 'a purge of the empty tenant deletes platform events only: expected 1 rows, got 0'
  },
  {
    defects: ['emptyTenantPurgesAll'],
    name: 'purge.platform-scope',
    message: 'a purge of the empty tenant deletes platform events only: expected 1 rows, got 0'
  },
  {
    defects: ['unscopedPurgesPlatformOnly'],
    name: 'purge.unscoped-all-tenants',
    message: 'a purge with no tenant deletes every tenant and the platform: reported 1, 2 left'
  },
  {
    defects: ['purgeEmptyIsMinusOne'],
    name: 'purge.empty',
    message: 'a purge that finds nothing reports 0, it reported -1'
  },
  {
    defects: ['purgeEmptyIsMinusOne'],
    name: 'purge.limit',
    message: 'a bounded purge deletes at most `limit` rows: reported 2, 3 left, then 2,1,-1'
  },
  {
    defects: ['countMergesReasons'],
    name: 'count-reason.groups',
    message:
      'a count has one row for each type and reason: expected login_failed|invalid_credentials|2 login_failed|locked_out|1 sessions_revoked|logout|3, got login_failed|invalid_credentials|3 sessions_revoked|logout|3'
  },
  {
    defects: ['countNullReasonIsEmpty'],
    name: 'count-reason.null-reason',
    message:
      'a type that carries no reason counts under a null reason: expected login|null|2, got login||2'
  },
  {
    defects: ['countNullReasonIsEmpty'],
    name: 'count-reason.window',
    message: 'a count takes `from` and leaves `to`: expected login|null|2, got login||2'
  },
  {
    defects: ['countNullReasonIsEmpty'],
    name: 'count-reason.types',
    message:
      'a count with no types counts every type: expected login|null|2 sessions_revoked|logout|1, got login||2 sessions_revoked|logout|1'
  },
  {
    defects: ['countNullReasonIsEmpty'],
    name: 'count-reason.scope',
    message: 'a tenant counts its own events: expected login|null|2, got login||2'
  },
  {
    defects: ['countToInclusive'],
    name: 'count-reason.window',
    message: 'a count takes `from` and leaves `to`: expected login|null|2, got login|null|3'
  },
  {
    defects: ['countIgnoresTypes'],
    name: 'count-reason.types',
    message:
      'a count restricted to types counts those types: expected sessions_revoked|logout|1, got login|null|2 sessions_revoked|logout|1'
  },
  {
    defects: ['countIgnoresTenant'],
    name: 'count-reason.scope',
    message: 'a tenant counts its own events: expected login|null|2, got login|null|4'
  },
  {
    defects: ['countCapsAtPage'],
    name: 'count-reason.exact-beyond-a-page',
    message:
      'a count is exact beyond the size of a page: expected login_failed|invalid_credentials|250, got login_failed|invalid_credentials|100'
  },
  {
    defects: ['countEmptyIsZeroRow'],
    name: 'count-reason.empty',
    message: 'a count of nothing is an empty list, with no row of zero'
  },
  {
    defects: ['countGroupsByTenant'],
    name: 'count-reason.plane-is-not-a-group',
    message:
      'the plane of an event is not a group of a count: expected login_failed|locked_out|2, got login_failed|locked_out|1 login_failed|locked_out|1'
  },
  {
    defects: ['countGroupsByTenant'],
    name: 'count-reason.scope',
    message: 'tenants add up: expected login|null|3, got login|null|1 login|null|2'
  },
  {
    defects: ['ipBusiestLast'],
    name: 'count-ip.busiest-first',
    message:
      'the busiest address comes first: expected 203.0.113.2|3|3 203.0.113.3|2|2 203.0.113.1|1|1, got 203.0.113.1|1|1 203.0.113.3|2|2 203.0.113.2|3|3'
  },
  {
    defects: ['ipBusiestLast'],
    name: 'count-ip.top-n',
    message:
      'a count keeps the `topN` busiest addresses: expected 203.0.113.10|5|5 203.0.113.11|4|4 203.0.113.12|3|3, got 203.0.113.12|3|3 203.0.113.11|4|4 203.0.113.10|5|5'
  },
  {
    defects: ['ipIgnoresTopN'],
    name: 'count-ip.top-n',
    message:
      'a count keeps the `topN` busiest addresses: expected 203.0.113.10|5|5 203.0.113.11|4|4 203.0.113.12|3|3, got 203.0.113.10|5|5 203.0.113.11|4|4 203.0.113.12|3|3 203.0.113.13|2|2 203.0.113.14|1|1'
  },
  {
    defects: ['ipIgnoresTopN'],
    name: 'count-ip.top-n-one',
    message:
      'a `topN` of 1 gives the busiest address alone: expected 203.0.113.2|2|2, got 203.0.113.1|1|1 203.0.113.2|2|2'
  },
  {
    defects: ['ipTopNOneMore'],
    name: 'count-ip.top-n',
    message:
      'a count keeps the `topN` busiest addresses: expected 203.0.113.10|5|5 203.0.113.11|4|4 203.0.113.12|3|3, got 203.0.113.10|5|5 203.0.113.11|4|4 203.0.113.12|3|3 203.0.113.13|2|2'
  },
  {
    defects: ['ipTopNOneMore'],
    name: 'count-ip.top-n-one',
    message:
      'a `topN` of 1 gives the busiest address alone: expected 203.0.113.2|2|2, got 203.0.113.1|1|1 203.0.113.2|2|2'
  },
  {
    defects: ['ipUsersAreEvents'],
    name: 'count-ip.distinct-users',
    message:
      'a repeated account counts once and an event with no account counts for none: expected 203.0.113.7|5|2, got 203.0.113.7|5|5'
  },
  {
    defects: ['ipUsersAreEvents'],
    name: 'count-ip.scope',
    message: 'the empty tenant is the platform: expected 203.0.113.9|1|0, got 203.0.113.9|1|1'
  },
  {
    defects: ['ipUsersAreBareIds'],
    name: 'count-ip.same-id-in-two-tenants',
    message:
      'one id in two tenants is two accounts, and its repeated events count once: expected conformance-<id>|3|2, got conformance-<id>|3|1'
  },
  {
    defects: ['ipUsersAreBareIds'],
    name: 'count-ip.same-id-on-two-planes',
    message:
      'one id on the dashboard plane and on the platform plane is two accounts: expected conformance-<id>|3|2, got conformance-<id>|3|1'
  },
  {
    defects: ['ipUsersIgnorePlane'],
    name: 'count-ip.same-id-on-two-planes',
    message:
      'one id on the dashboard plane and on the platform plane is two accounts: expected conformance-<id>|3|2, got conformance-<id>|3|1'
  },
  {
    defects: ['ipUsersAreEvents'],
    name: 'count-ip.same-id-in-two-tenants',
    message:
      'one id in two tenants is two accounts, and its repeated events count once: expected conformance-<id>|3|2, got conformance-<id>|3|3'
  },
  {
    defects: ['ipUsersAreEvents'],
    name: 'count-ip.same-id-on-two-planes',
    message:
      'one id on the dashboard plane and on the platform plane is two accounts: expected conformance-<id>|3|2, got conformance-<id>|3|3'
  },
  {
    defects: ['platformTenantMangled'],
    name: 'count-ip.same-id-on-two-planes',
    message:
      'one id on the dashboard plane and on the platform plane is two accounts: expected conformance-<id>|3|2, got '
  },
  {
    defects: ['ipUsersOfBusiest'],
    name: 'count-ip.groups-by-stored-address',
    message:
      'a count has one row for each stored address: expected 2001:DB8::A|1|1 2001:db8::a|1|1 203.0.113.7|2|2 203.0.113.8|1|1 unknown|1|1, got 2001:DB8::A|1|2 2001:db8::a|1|2 203.0.113.7|2|2 203.0.113.8|1|2 unknown|1|2'
  },
  {
    defects: ['ipUsersOfBusiest'],
    name: 'count-ip.busiest-first',
    message:
      'the busiest address comes first: expected 203.0.113.2|3|3 203.0.113.3|2|2 203.0.113.1|1|1, got 203.0.113.2|3|3 203.0.113.3|2|3 203.0.113.1|1|3'
  },
  {
    defects: ['ipUsersOfBusiest'],
    name: 'count-ip.top-n',
    message:
      'a count keeps the `topN` busiest addresses: expected 203.0.113.10|5|5 203.0.113.11|4|4 203.0.113.12|3|3, got 203.0.113.10|5|5 203.0.113.11|4|5 203.0.113.12|3|5'
  },
  {
    defects: ['ipUsersOfBusiest'],
    name: 'count-ip.distinct-per-address',
    message:
      'the accounts of an address are counted for that address: expected 203.0.113.7|2|2 203.0.113.8|1|1, got 203.0.113.7|2|2 203.0.113.8|1|2'
  },
  {
    defects: ['ipUsersOfBusiest'],
    name: 'count-ip.types',
    message:
      'a count with no types counts every type: expected 203.0.113.7|2|2 203.0.113.8|1|1, got 203.0.113.7|2|2 203.0.113.8|1|2'
  },
  {
    defects: ['ipUsersOfBusiest'],
    name: 'count-ip.scope',
    message:
      'tenants add up: expected 203.0.113.7|2|2 203.0.113.8|1|1, got 203.0.113.7|2|2 203.0.113.8|1|2'
  },
  {
    defects: ['ipFoldsCase'],
    name: 'count-ip.groups-by-stored-address',
    message:
      'a count has one row for each stored address: expected 2001:DB8::A|1|1 2001:db8::a|1|1 203.0.113.7|2|2 203.0.113.8|1|1 unknown|1|1, got 2001:db8::a|2|2 203.0.113.7|2|2 203.0.113.8|1|1 unknown|1|1'
  },
  {
    defects: ['ipEmptyIsZeroRow'],
    name: 'count-ip.empty',
    message: 'a count of nothing is an empty list'
  },
  {
    defects: ['ipCapsAtPage'],
    name: 'count-ip.exact-beyond-a-page',
    message:
      'a count is exact beyond the size of a page: expected 203.0.113.7|250|250, got 203.0.113.7|100|250'
  },
  {
    defects: ['ipToInclusive'],
    name: 'count-ip.window',
    message: 'a count takes `from` and leaves `to`: expected 203.0.113.7|2|2, got 203.0.113.7|3|3'
  },
  {
    defects: ['ipIgnoresTypes'],
    name: 'count-ip.types',
    message:
      'a count restricted to types counts those types: expected 203.0.113.8|1|1, got 203.0.113.7|2|2 203.0.113.8|1|1'
  },
  {
    defects: ['ipIgnoresTenant'],
    name: 'count-ip.scope',
    message:
      'a tenant counts its own events: expected 203.0.113.7|2|2, got 203.0.113.7|2|2 203.0.113.8|1|1 203.0.113.9|1|0'
  },
  {
    defects: ['purgeLeavesCounters'],
    name: 'purge.reads-agree',
    message: 'counts reflect a purge: one event is left'
  }
]
