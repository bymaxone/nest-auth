/**
 * @fileoverview The failure messages of the append, scope, filter and window cases: what each case says under each wrong store of the
 * matrix, with the ids and instants a run draws replaced by tokens. Spec-only; read by the messages
 * spec.
 *
 * @layer Testing
 */

import type { Defect } from './broken-auth-event-store'

/** The message a case fails with under the wrong store the defects build. */
export interface MessageRow {
  defects: Defect[]
  name: string
  message: string
}

/** The append and list cases' failure messages, one per broken store. */
export const READ_MESSAGES: MessageRow[] = [
  {
    defects: ['dropsVia'],
    name: 'append.round-trip',
    message: 'sessionFamily came back as null, stored as "<id>"'
  },
  {
    defects: ['dropsVia'],
    name: 'list.filter.session-family',
    message: 'a read of one family: expected 1 rows, got 0'
  },
  {
    defects: ['nullAsEmpty'],
    name: 'append.nulls-kept',
    message: 'userId came back as "", stored as null'
  },
  {
    defects: ['nullAsEmpty'],
    name: 'append.every-type',
    message: 'reason came back as "", stored as null'
  },
  {
    defects: ['platformTenantMangled'],
    name: 'append.platform-row',
    message: 'an event of the platform plane must be returned'
  },
  {
    defects: ['platformTenantMangled'],
    name: 'list.scope.platform-tenant-is-a-tenant',
    message: 'the platform event of a read of the empty tenant must be returned'
  },
  {
    defects: ['platformTenantMangled'],
    name: 'list.scope.tenant-ids',
    message: 'the platform event of a read that lists the empty tenant must be returned'
  },
  {
    defects: ['platformTenantMangled'],
    name: 'list.scope.plane',
    message: 'the platform event of a platform read must be returned'
  },
  {
    defects: ['truncatesUserAgent'],
    name: 'append.text-verbatim',
    message:
      'userAgent came back as "é xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx... (257 characters), stored as "é xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx... (514 characters)'
  },
  {
    defects: ['lowercasesIp'],
    name: 'append.text-verbatim',
    message: 'ip came back as "fe80::abcd", stored as "FE80::ABCD"'
  },
  {
    defects: ['lowercasesIp'],
    name: 'list.filter.ip',
    message: 'a read of the address "FE80::ABCD" returns that address only: expected 1 rows, got 0'
  },
  {
    defects: ['keepsCallersObject'],
    name: 'append.copy-in',
    message: 'type came back as "logout", stored as "register"'
  },
  {
    defects: ['rejectsLaterTypes'],
    name: 'append.every-type',
    message: 'type "oauth_login" is not in the column\'s enum'
  },
  {
    defects: ['losesRacingAppends'],
    name: 'append.concurrent',
    message: 'an event appended together with others must be returned'
  },
  {
    defects: ['ignoresTenantId'],
    name: 'list.scope.tenant-isolation',
    message: 'a read of one tenant returns that tenant only: expected 1 rows, got 2'
  },
  {
    defects: ['ignoresTenantId'],
    name: 'list.scope.platform-tenant-is-a-tenant',
    message: 'the empty tenant names the platform plane, never an absent tenant'
  },
  {
    defects: ['ignoresTenantId'],
    name: 'list.scope.tenant-excludes-platform',
    message: 'a read of a tenant returns that tenant only: expected 1 rows, got 2'
  },
  {
    defects: ['ignoresTenantId'],
    name: 'list.scope.plane-and-tenant',
    message: 'the empty tenant holds no dashboard event'
  },
  {
    defects: ['emptyTenantIsAbsent'],
    name: 'list.scope.platform-tenant-is-a-tenant',
    message: 'the empty tenant names the platform plane, never an absent tenant'
  },
  {
    defects: ['emptyTenantIsAbsent'],
    name: 'list.scope.plane-and-tenant',
    message: 'the empty tenant holds no dashboard event'
  },
  {
    defects: ['tenantIncludesPlatform'],
    name: 'list.scope.tenant-excludes-platform',
    message: 'a read of a tenant returns that tenant only: expected 1 rows, got 2'
  },
  {
    defects: ['tenantIncludesPlatform'],
    name: 'list.scope.plane-and-tenant',
    message: 'a tenant holds no platform event'
  },
  {
    defects: ['firstTenantIdOnly'],
    name: 'list.scope.tenant-ids',
    message: 'a read of two tenants returns those two only: expected 2 rows, got 1'
  },
  {
    defects: ['firstTenantIdOnly'],
    name: 'list.scope.fifty-tenants',
    message: 'a read of fifty tenants: expected 50 rows, got 1'
  },
  {
    defects: ['firstTenantIdOnly'],
    name: 'list.scope.plane',
    message: 'the platform event of a platform read must be returned'
  },
  {
    defects: ['capsTenantIds'],
    name: 'list.scope.fifty-tenants',
    message: 'a read of fifty tenants: expected 50 rows, got 32'
  },
  {
    defects: ['unscopedIsPlatformOnly'],
    name: 'list.scope.unscoped-spans-everything',
    message: 'an event of tenant "tenant-<id>" must be returned'
  },
  {
    defects: ['ignoresPlane'],
    name: 'list.scope.plane',
    message: 'a read of the platform plane returns no dashboard event'
  },
  {
    defects: ['ignoresPlane'],
    name: 'list.scope.plane-and-tenant',
    message: 'the empty tenant holds no dashboard event'
  },
  {
    defects: ['planeShadowsTenant'],
    name: 'list.scope.plane-and-tenant',
    message: 'the empty tenant holds no dashboard event'
  },
  {
    defects: ['typesFirstOnly'],
    name: 'list.filter.types',
    message: 'a read of two types returns both and no other: expected 2 rows, got 1'
  },
  {
    defects: ['reasonOrType'],
    name: 'list.filter.reasons',
    message:
      'a reason matches the reason of a row, never its type or a null reason: expected 1 rows, got 2'
  },
  {
    defects: ['typesOrReasons'],
    name: 'list.filter.types-and-reasons',
    message: 'a type and a reason apply together: expected 1 rows, got 3'
  },
  {
    defects: ['userIdPrefix'],
    name: 'list.filter.user-id',
    message: 'a read of one account: expected 1 rows, got 2'
  },
  {
    defects: ['emailInsensitive'],
    name: 'list.filter.email',
    message:
      'an address is compared exactly, letter case and `%` and `_` included: expected 1 rows, got 2'
  },
  {
    defects: ['emailLike'],
    name: 'list.filter.email',
    message:
      'an address is compared exactly, letter case and `%` and `_` included: expected 1 rows, got 2'
  },
  {
    defects: ['emailRegex'],
    name: 'list.filter.email',
    message:
      'an address is compared exactly, letter case and `%` and `_` included: expected 1 rows, got 0'
  },
  {
    defects: ['ipPrefix'],
    name: 'list.filter.ip',
    message: 'a read of the address "203.0.113.1" returns that address only: expected 1 rows, got 2'
  },
  {
    defects: ['ipNormalised'],
    name: 'list.filter.ip',
    message: 'a read of the address "FE80::ABCD" returns that address only: expected 1 rows, got 2'
  },
  {
    defects: ['sessionFamilyPrefix'],
    name: 'list.filter.session-family',
    message: 'a read of one family: expected 1 rows, got 2'
  },
  {
    defects: ['firstFilterOnly'],
    name: 'list.filter.types-and-reasons',
    message: 'a type and a reason apply together: expected 1 rows, got 2'
  },
  {
    defects: ['firstFilterOnly'],
    name: 'list.filter.combined',
    message: 'every given filter applies: expected 1 rows, got 3'
  },
  {
    defects: ['absentUserIsNotNull'],
    name: 'append.nulls-kept',
    message: 'an event with nulls must be returned'
  },
  {
    defects: ['absentUserIsNotNull'],
    name: 'append.platform-row',
    message: 'an event of the platform plane must be returned'
  },
  {
    defects: ['absentUserIsNotNull'],
    name: 'list.filter.absent-means-all',
    message: 'a read with no filter returns every row, null fields included: expected 2 rows, got 1'
  },
  {
    defects: ['filterAfterLimit'],
    name: 'list.filter.before-limit',
    message: 'the one row of the type, though newer rows of other types exist must be returned'
  },
  {
    defects: ['fromExclusive'],
    name: 'list.window.from-inclusive',
    message: 'an event at the instant `from` is inside the window: expected 2 rows, got 1'
  },
  {
    defects: ['fromExclusive'],
    name: 'list.window.millisecond-precision',
    message: 'events a millisecond apart are told apart: expected 1 rows, got 0'
  },
  {
    defects: ['toInclusive'],
    name: 'list.window.to-exclusive',
    message: 'an event at the instant `to` is outside the window: expected 1 rows, got 2'
  },
  {
    defects: ['toInclusive'],
    name: 'list.window.millisecond-precision',
    message: 'events a millisecond apart are told apart: expected 1 rows, got 2'
  },
  {
    defects: ['secondPrecision'],
    name: 'list.window.millisecond-precision',
    message: 'events a millisecond apart are told apart: expected 1 rows, got 0'
  },
  {
    defects: ['emptyPageCursor'],
    name: 'list.scope.plane-and-tenant',
    message: 'the cursor did not end within 200 pages'
  },
  {
    defects: ['emptyPageCursor'],
    name: 'list.filter.email',
    message: 'the cursor did not end within 200 pages'
  }
]
