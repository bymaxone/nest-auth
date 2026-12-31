/**
 * @fileoverview The rows of the authentication event port matrix: a rule the port states, a wrong
 * store, the case that must reject it and, where the same fault breaks a second rule, that case and why.
 * Spec-only; shared by the matrix spec and the check that every case has a broken store.
 *
 * @layer Testing
 */

import type { Defect } from './broken-auth-event-store'

/** One rule of the port, a store that breaks it, and the cases that must say so. */
export interface MatrixRow {
  rule: string
  wrongStore: string
  defects: Defect[]
  failsIn: string
  /** The other cases the same fault breaks, each with the reason it does. */
  alsoFails?: { name: string; because: string }[]
}

const PAGE_CUT = 'it needs a page cut at the limit'
const ORDER = 'it checks the order of the rows it reads'
const FOLLOWS = 'it follows a cursor over rows'

const NULL_COUNT = 'it counts events of a type that carries no reason'
const ACCOUNTS = 'it counts addresses with different numbers of accounts'
const READS_PLATFORM = 'it reads the platform event back'

/** The wrong stores the kit must fail, and the case each one fails in. */
export const MATRIX: MatrixRow[] = [
  {
    rule: 'append: every field of the record is stored',
    wrongStore: 'via and sessionFamily are not written',
    defects: ['dropsVia'],
    failsIn: 'append.round-trip',
    alsoFails: [
      { name: 'list.filter.session-family', because: 'it reads the family back to filter on it' },
      { name: 'list.page.cursor-small', because: 'it filters on the family it wrote' }
    ]
  },
  {
    rule: 'append: a null field stays null',
    wrongStore: 'null userId, email and reason are written as the empty string',
    defects: ['nullAsEmpty'],
    failsIn: 'append.nulls-kept',
    alsoFails: [
      {
        name: 'append.every-type',
        because: 'it compares the null reason of the types that carry none'
      },
      { name: 'count-reason.null-reason', because: NULL_COUNT },
      { name: 'count-reason.window', because: NULL_COUNT },
      { name: 'count-reason.types', because: NULL_COUNT },
      { name: 'count-reason.scope', because: NULL_COUNT },
      {
        name: 'count-ip.distinct-users',
        because: 'it counts an event with no account as an account'
      },
      {
        name: 'count-ip.scope',
        because: 'it counts a platform event with no account as an account'
      }
    ]
  },
  {
    rule: 'append: the platform plane has the empty tenant',
    wrongStore: 'the empty tenant is written under another name',
    defects: ['platformTenantMangled'],
    failsIn: 'append.platform-row',
    alsoFails: [
      { name: 'count-ip.same-id-on-two-planes', because: READS_PLATFORM },
      { name: 'count-ip.scope', because: READS_PLATFORM },
      { name: 'count-reason.plane-is-not-a-group', because: READS_PLATFORM },
      { name: 'count-reason.scope', because: READS_PLATFORM },
      { name: 'list.scope.platform-tenant-is-a-tenant', because: READS_PLATFORM },
      { name: 'list.scope.tenant-ids', because: READS_PLATFORM },
      { name: 'list.scope.plane', because: READS_PLATFORM }
    ]
  },
  {
    rule: 'append: the user agent and the address are stored as given, up to 512 characters',
    wrongStore: 'the user agent is cut at 255 characters',
    defects: ['truncatesUserAgent'],
    failsIn: 'append.text-verbatim'
  },
  {
    rule: 'append: the address is stored as given',
    wrongStore: 'the address is written in lower case',
    defects: ['lowercasesIp'],
    failsIn: 'append.text-verbatim',
    alsoFails: [
      { name: 'list.filter.ip', because: 'it filters on an address in capitals' },
      {
        name: 'count-ip.groups-by-stored-address',
        because: 'it counts an address in capitals apart from the same one in lower case'
      }
    ]
  },
  {
    rule: 'append: the record is copied, a later change by the caller changes nothing stored',
    wrongStore: "the caller's object is the stored row",
    defects: ['keepsCallersObject'],
    failsIn: 'append.copy-in'
  },
  {
    rule: 'append: every type of the vocabulary is accepted',
    wrongStore: 'the type column lacks the later types',
    defects: ['rejectsLaterTypes'],
    failsIn: 'append.every-type'
  },
  {
    rule: 'append: appends that race are all stored',
    wrongStore: 'a read-modify-write that loses the appends that overlap',
    defects: ['losesRacingAppends'],
    failsIn: 'append.concurrent'
  },
  {
    rule: 'list: an event of one tenant is never returned for another',
    wrongStore: 'the tenant of the read is ignored',
    defects: ['ignoresTenantId'],
    failsIn: 'list.scope.tenant-isolation',
    alsoFails: [
      {
        name: 'list.scope.platform-tenant-is-a-tenant',
        because: 'the empty tenant is ignored too'
      },
      {
        name: 'list.scope.tenant-excludes-platform',
        because: "it returns the platform event beside the tenant's"
      },
      {
        name: 'list.scope.plane-and-tenant',
        because: 'it returns the dashboard event of the tenant'
      }
    ]
  },
  {
    rule: "list: the empty tenant is the platform plane's tenant, not an absent one",
    wrongStore: 'the empty tenant reads as no tenant, which spans every tenant',
    defects: ['emptyTenantIsAbsent'],
    failsIn: 'list.scope.platform-tenant-is-a-tenant',
    alsoFails: [
      {
        name: 'list.scope.plane-and-tenant',
        because: 'it returns the dashboard event of every tenant'
      }
    ]
  },
  {
    rule: 'list: a read of one tenant never returns the platform plane',
    wrongStore: 'a tenant read also matches the empty tenant',
    defects: ['tenantIncludesPlatform'],
    failsIn: 'list.scope.tenant-excludes-platform',
    alsoFails: [
      {
        name: 'list.scope.plane-and-tenant',
        because: 'it returns the platform event of the tenant read'
      }
    ]
  },
  {
    rule: 'list: a read of several tenants returns each of them',
    wrongStore: 'only the first tenant of the list is read',
    defects: ['firstTenantIdOnly'],
    failsIn: 'list.scope.tenant-ids',
    alsoFails: [
      { name: 'list.scope.fifty-tenants', because: 'it lists fifty tenants' },
      { name: 'list.scope.plane', because: 'it lists the tenant and the empty tenant' },
      { name: 'list.page.cursor-survives-purge', because: 'it lists two tenants' }
    ]
  },
  {
    rule: 'list: a read of fifty tenants returns each of them',
    wrongStore: 'the list of tenants is cut at 32',
    defects: ['capsTenantIds'],
    failsIn: 'list.scope.fifty-tenants'
  },
  {
    rule: 'list: a read that names no tenant spans every tenant and the platform plane',
    wrongStore: 'no tenant reads as the platform plane',
    defects: ['unscopedIsPlatformOnly'],
    failsIn: 'list.scope.unscoped-spans-everything'
  },
  {
    rule: 'list: plane returns only the events of that plane',
    wrongStore: 'the plane filter is ignored',
    defects: ['ignoresPlane'],
    failsIn: 'list.scope.plane',
    alsoFails: [
      {
        name: 'list.scope.plane-and-tenant',
        because: 'it returns the platform event of the empty tenant'
      }
    ]
  },
  {
    rule: 'list: the plane and the tenant filters apply together',
    wrongStore: 'a plane filter replaces the tenant of the read',
    defects: ['planeShadowsTenant'],
    failsIn: 'list.scope.plane-and-tenant'
  },
  {
    rule: 'list: a read of several types returns each of them',
    wrongStore: 'only the first type is read',
    defects: ['typesFirstOnly'],
    failsIn: 'list.filter.types'
  },
  {
    rule: 'list: a reason matches the reason of a row, not its type',
    wrongStore: 'a null reason matches the type name',
    defects: ['reasonOrType'],
    failsIn: 'list.filter.reasons'
  },
  {
    rule: 'list: a type and a reason apply together',
    wrongStore: 'the two are joined with OR',
    defects: ['typesOrReasons'],
    failsIn: 'list.filter.types-and-reasons'
  },
  {
    rule: 'list: an account is matched exactly',
    wrongStore: 'a truncated id is compared',
    defects: ['userIdPrefix'],
    failsIn: 'list.filter.user-id'
  },
  {
    rule: 'list: an address is matched exactly, letter case included',
    wrongStore: 'the comparison folds letter case',
    defects: ['emailInsensitive'],
    failsIn: 'list.filter.email'
  },
  {
    rule: 'list: an address is matched exactly, `%` and `_` included',
    wrongStore: 'the address is a `LIKE` pattern',
    defects: ['emailLike'],
    failsIn: 'list.filter.email'
  },
  {
    rule: 'list: an address is matched exactly, `.` included',
    wrongStore: 'the address is a regular expression',
    defects: ['emailRegex'],
    failsIn: 'list.filter.email'
  },
  {
    rule: 'list: a network address is matched exactly, a longer one is another',
    wrongStore: 'the address is a prefix',
    defects: ['ipPrefix'],
    failsIn: 'list.filter.ip'
  },
  {
    rule: 'list: a network address is matched as stored, letter case included',
    wrongStore: 'the address is normalised',
    defects: ['ipNormalised'],
    failsIn: 'list.filter.ip'
  },
  {
    rule: 'list: a session family is matched exactly',
    wrongStore: 'a truncated id is compared',
    defects: ['sessionFamilyPrefix'],
    failsIn: 'list.filter.session-family'
  },
  {
    rule: 'list: every given filter applies',
    wrongStore: 'only the first filter given applies',
    defects: ['firstFilterOnly'],
    failsIn: 'list.filter.combined',
    alsoFails: [{ name: 'list.filter.types-and-reasons', because: 'it gives two filters' }]
  },
  {
    rule: 'list: an absent filter excludes nothing, null fields included',
    wrongStore: 'an absent account means "has an account"',
    defects: ['absentUserIsNotNull'],
    failsIn: 'list.filter.absent-means-all',
    alsoFails: [
      { name: 'append.nulls-kept', because: 'it reads the row with a null account back' },
      { name: 'append.platform-row', because: 'it reads a platform row with a null account back' }
    ]
  },
  {
    rule: 'list: the filter applies before the page is cut',
    wrongStore: 'the type filter is applied to a page already cut',
    defects: ['filterAfterLimit'],
    failsIn: 'list.filter.before-limit'
  },
  {
    rule: 'list: `from` is inclusive',
    wrongStore: '`from` is exclusive',
    defects: ['fromExclusive'],
    failsIn: 'list.window.from-inclusive',
    alsoFails: [
      { name: 'list.window.millisecond-precision', because: 'its window starts at a row' }
    ]
  },
  {
    rule: 'list: `to` is exclusive',
    wrongStore: '`to` is inclusive',
    defects: ['toInclusive'],
    failsIn: 'list.window.to-exclusive',
    alsoFails: [{ name: 'list.window.millisecond-precision', because: 'its window ends at a row' }]
  },
  {
    rule: 'list: instants a millisecond apart are told apart',
    wrongStore: 'the instant is stored to the second',
    defects: ['secondPrecision'],
    failsIn: 'list.window.millisecond-precision'
  },
  {
    rule: 'list: newest first',
    wrongStore: 'rows come back oldest first',
    defects: ['oldestFirst'],
    failsIn: 'list.order.newest-first',
    alsoFails: [
      { name: 'list.page.every-row-once', because: ORDER },
      { name: 'list.page.cursor-survives-append', because: ORDER },
      { name: 'list.page.cursor-survives-purge', because: ORDER }
    ]
  },
  {
    rule: 'list: a page holds at most `limit` rows',
    wrongStore: 'the limit is ignored and every row comes back',
    defects: ['ignoresLimit'],
    failsIn: 'list.page.limit',
    alsoFails: [
      { name: 'list.page.last-page-has-no-cursor', because: PAGE_CUT },
      { name: 'list.page.cursor-survives-append', because: PAGE_CUT },
      { name: 'list.page.cursor-survives-purge', because: PAGE_CUT },
      { name: 'list.page.cursor-small', because: PAGE_CUT }
    ]
  },
  {
    rule: 'list: the page with the final row has no cursor',
    wrongStore: 'a full page always carries a cursor',
    defects: ['cursorWhenFull'],
    failsIn: 'list.page.last-page-has-no-cursor'
  },
  {
    rule: 'list: pages give every row once',
    wrongStore: 'the cursor skips a row after every page',
    defects: ['skipsRowPerPage'],
    failsIn: 'list.page.every-row-once',
    alsoFails: [
      { name: 'list.page.last-page-has-no-cursor', because: FOLLOWS },
      { name: 'list.page.ties-across-pages', because: FOLLOWS },
      { name: 'list.page.tie-order-deterministic', because: FOLLOWS },
      { name: 'list.page.cursor-survives-append', because: FOLLOWS },
      { name: 'list.page.cursor-survives-purge', because: FOLLOWS },
      {
        name: 'list.page.cursor-small',
        because: 'it gives no cursor when one row is left after the page'
      }
    ]
  },
  {
    rule: 'list: rows sharing an instant are neither dropped nor repeated across pages',
    wrongStore: 'the cursor holds the instant alone',
    defects: ['cursorOnInstantOnly'],
    failsIn: 'list.page.ties-across-pages',
    alsoFails: [
      { name: 'list.page.tie-order-deterministic', because: 'it pages over rows that tie' }
    ]
  },
  {
    rule: 'list: rows sharing an instant keep one order whatever the page size',
    wrongStore: 'ties are ordered by the page size',
    defects: ['unorderedTies'],
    failsIn: 'list.page.tie-order-deterministic',
    alsoFails: [
      {
        name: 'list.page.cursor-survives-purge',
        because: 'its cursor names the row the case purges'
      }
    ]
  },
  {
    rule: 'list: a cursor keeps its place when events are appended',
    wrongStore: 'the cursor is an offset into the newest-first rows',
    defects: ['offsetCursor'],
    failsIn: 'list.page.cursor-survives-append',
    alsoFails: [{ name: 'list.page.cursor-survives-purge', because: 'the purge moves the offset' }]
  },
  {
    rule: 'list: a cursor keeps its place when the row it names is purged',
    wrongStore: 'the cursor names a row id and restarts when that row is gone',
    defects: ['cursorNamesRowId'],
    failsIn: 'list.page.cursor-survives-purge'
  },
  {
    rule: 'list: the cursor is small',
    wrongStore: 'the cursor carries the whole query',
    defects: ['cursorEmbedsQuery'],
    failsIn: 'list.page.cursor-small'
  },
  {
    rule: 'list: an empty window answers no rows and no cursor',
    wrongStore: 'an empty page carries an empty cursor',
    defects: ['emptyPageCursor'],
    failsIn: 'list.page.empty',
    alsoFails: [
      {
        name: 'list.filter.email',
        because: 'its read of a query that matches no row ends on an empty page'
      },
      {
        name: 'list.scope.plane-and-tenant',
        because: 'its read of a query that matches no row ends on an empty page'
      },
      {
        name: 'purge.platform-scope',
        because: 'its read of a query that matches no row ends on an empty page'
      },
      {
        name: 'purge.unscoped-all-tenants',
        because: 'its read of a query that matches no row ends on an empty page'
      }
    ]
  },
  {
    rule: 'list: a row has the twelve fields of an event and no other',
    wrongStore: 'rows come back with the store column `_id`',
    defects: ['rawRows'],
    failsIn: 'list.row-shape'
  },
  {
    rule: 'list: a read returns copies',
    wrongStore: 'the store returns the objects it keeps',
    defects: ['returnsOwnObjects'],
    failsIn: 'list.copy-out'
  },
  {
    rule: 'list: a read accepts a signal',
    wrongStore: 'the second argument is refused',
    defects: ['refusesSignal'],
    failsIn: 'list.signal-accepted'
  },
  {
    rule: 'purge: a row at `before` stays',
    wrongStore: '`before` is inclusive',
    defects: ['purgeInclusive'],
    failsIn: 'purge.older-than-before-only',
    alsoFails: [{ name: 'purge.reads-agree', because: 'it purges up to a row and counts the rest' }]
  },
  {
    rule: 'purge: the answer is the rows deleted',
    wrongStore: 'the answer is the limit asked for',
    defects: ['purgeReturnsLimit'],
    failsIn: 'purge.returns-deleted-count',
    alsoFails: [
      { name: 'purge.older-than-before-only', because: 'it reads the answer' },
      { name: 'purge.limit', because: 'it reads the answer' },
      { name: 'purge.tenant-scope', because: 'it reads the answer' },
      { name: 'purge.unscoped-all-tenants', because: 'it reads the answer' }
    ]
  },
  {
    rule: 'purge: a call deletes at most `limit` rows',
    wrongStore: 'the limit is ignored',
    defects: ['purgeIgnoresLimit'],
    failsIn: 'purge.limit'
  },
  {
    rule: 'purge: a bounded call never deletes a row at or after `before`',
    wrongStore: 'a bounded call deletes the oldest rows whatever `before` says',
    defects: ['purgeLimitIgnoresBefore'],
    failsIn: 'purge.limit-keeps-newer',
    alsoFails: [
      { name: 'purge.older-than-before-only', because: 'it keeps a row at `before`' },
      { name: 'purge.returns-deleted-count', because: 'it keeps rows after `before`' },
      { name: 'purge.reads-agree', because: 'it keeps a row at `before`' }
    ]
  },
  {
    rule: 'purge: only the tenant asked for is purged',
    wrongStore: 'the tenant is ignored',
    defects: ['purgeIgnoresTenant'],
    failsIn: 'purge.tenant-scope',
    alsoFails: [
      { name: 'purge.platform-scope', because: 'it keeps the rows of a tenant' },
      { name: 'list.page.cursor-survives-purge', because: 'it purges one of two tenants it reads' }
    ]
  },
  {
    rule: 'purge: the empty tenant is the platform only',
    wrongStore: 'the empty tenant is read as no tenant',
    defects: ['emptyTenantPurgesAll'],
    failsIn: 'purge.platform-scope'
  },
  {
    rule: 'purge: no tenant purges every tenant and the platform',
    wrongStore: 'no tenant is read as the platform',
    defects: ['unscopedPurgesPlatformOnly'],
    failsIn: 'purge.unscoped-all-tenants'
  },
  {
    rule: 'purge: nothing to delete answers 0',
    wrongStore: 'an empty purge answers -1',
    defects: ['purgeEmptyIsMinusOne'],
    failsIn: 'purge.empty',
    alsoFails: [{ name: 'purge.limit', because: 'its last call finds nothing left' }]
  },
  {
    rule: 'count: a group is a type and a reason',
    wrongStore: 'the reasons of a type are added into one row',
    defects: ['countMergesReasons'],
    failsIn: 'count-reason.groups'
  },
  {
    rule: 'count: a type with no reason counts under a null reason',
    wrongStore: 'a null reason is answered as the empty string',
    defects: ['countNullReasonIsEmpty'],
    failsIn: 'count-reason.null-reason',
    alsoFails: [
      { name: 'count-reason.window', because: NULL_COUNT },
      { name: 'count-reason.types', because: NULL_COUNT },
      { name: 'count-reason.scope', because: NULL_COUNT }
    ]
  },
  {
    rule: 'count: the window takes `from` and leaves `to`',
    wrongStore: 'the instant `to` is counted',
    defects: ['countToInclusive'],
    failsIn: 'count-reason.window'
  },
  {
    rule: 'count: only the types asked for are counted',
    wrongStore: 'the types are ignored',
    defects: ['countIgnoresTypes'],
    failsIn: 'count-reason.types'
  },
  {
    rule: 'count: the scope of the read is kept',
    wrongStore: 'the tenants of the read are ignored',
    defects: ['countIgnoresTenant'],
    failsIn: 'count-reason.scope'
  },
  {
    rule: 'count: a count is exact beyond a page',
    wrongStore: 'a count stops at 100',
    defects: ['countCapsAtPage'],
    failsIn: 'count-reason.exact-beyond-a-page'
  },
  {
    rule: 'count: nothing to count answers no row',
    wrongStore: 'an empty count answers a row of zero',
    defects: ['countEmptyIsZeroRow'],
    failsIn: 'count-reason.empty'
  },
  {
    rule: 'count: tenants and the platform add up, they are not groups',
    wrongStore: 'each tenant of the read has rows of its own',
    defects: ['countGroupsByTenant'],
    failsIn: 'count-reason.plane-is-not-a-group',
    alsoFails: [{ name: 'count-reason.scope', because: 'it adds the counts of two tenants' }]
  },
  {
    rule: 'count-ip: the busiest address comes first',
    wrongStore: 'the busiest address comes last',
    defects: ['ipBusiestLast'],
    failsIn: 'count-ip.busiest-first',
    alsoFails: [{ name: 'count-ip.top-n', because: 'it reads the busiest addresses in order' }]
  },
  {
    rule: 'count-ip: `topN` cuts the list',
    wrongStore: 'every address comes back',
    defects: ['ipIgnoresTopN'],
    failsIn: 'count-ip.top-n',
    alsoFails: [{ name: 'count-ip.top-n-one', because: 'it cuts the list at one' }]
  },
  {
    rule: 'count-ip: `topN` is not exceeded',
    wrongStore: 'one address more than `topN` comes back',
    defects: ['ipTopNOneMore'],
    failsIn: 'count-ip.top-n-one',
    alsoFails: [{ name: 'count-ip.top-n', because: 'it cuts the list at three' }]
  },
  {
    rule: 'count-ip: distinct users are accounts, not events',
    wrongStore: 'the distinct users of an address are its events',
    defects: ['ipUsersAreEvents'],
    failsIn: 'count-ip.distinct-users',
    alsoFails: [
      {
        name: 'count-ip.same-id-in-two-tenants',
        because: 'it counts a repeated event as an account'
      },
      {
        name: 'count-ip.same-id-on-two-planes',
        because: 'it counts a repeated event as an account'
      },
      { name: 'count-ip.scope', because: 'it counts a platform event with no account' }
    ]
  },
  {
    rule: 'count-ip: an account is its tenant and its id',
    wrongStore: 'the accounts of an address are its bare user ids',
    defects: ['ipUsersAreBareIds'],
    failsIn: 'count-ip.same-id-in-two-tenants',
    alsoFails: [
      { name: 'count-ip.same-id-on-two-planes', because: 'it merges one id of two planes' }
    ]
  },
  {
    rule: 'count-ip: an account is its plane too',
    wrongStore: 'the accounts of an address are keyed on the tenant and the id, without the plane',
    defects: ['ipUsersIgnorePlane'],
    failsIn: 'count-ip.same-id-on-two-planes',
    alsoFails: []
  },
  {
    rule: 'count-ip: the accounts of an address are its own',
    wrongStore: 'every address answers the largest number of accounts',
    defects: ['ipUsersOfBusiest'],
    failsIn: 'count-ip.distinct-per-address',
    alsoFails: [
      { name: 'count-ip.groups-by-stored-address', because: ACCOUNTS },
      { name: 'count-ip.busiest-first', because: ACCOUNTS },
      { name: 'count-ip.top-n', because: ACCOUNTS },
      { name: 'count-ip.types', because: ACCOUNTS },
      { name: 'count-ip.scope', because: ACCOUNTS }
    ]
  },
  {
    rule: 'count-ip: an address is a group as stored',
    wrongStore: 'addresses that differ in case are added into one row',
    defects: ['ipFoldsCase'],
    failsIn: 'count-ip.groups-by-stored-address'
  },
  {
    rule: 'count-ip: nothing to count answers no row',
    wrongStore: 'an empty count answers a row of zero',
    defects: ['ipEmptyIsZeroRow'],
    failsIn: 'count-ip.empty'
  },
  {
    rule: 'count-ip: a count is exact beyond a page',
    wrongStore: 'a count stops at 100',
    defects: ['ipCapsAtPage'],
    failsIn: 'count-ip.exact-beyond-a-page'
  },
  {
    rule: 'count-ip: the window takes `from` and leaves `to`',
    wrongStore: 'the instant `to` is counted',
    defects: ['ipToInclusive'],
    failsIn: 'count-ip.window'
  },
  {
    rule: 'count-ip: only the types asked for are counted',
    wrongStore: 'the types are ignored',
    defects: ['ipIgnoresTypes'],
    failsIn: 'count-ip.types'
  },
  {
    rule: 'count-ip: the scope of the read is kept',
    wrongStore: 'the tenants of the read are ignored',
    defects: ['ipIgnoresTenant'],
    failsIn: 'count-ip.scope'
  },
  {
    rule: 'purge: counts follow the rows',
    wrongStore: 'the counters are not decremented',
    defects: ['purgeLeavesCounters'],
    failsIn: 'purge.reads-agree'
  }
]
