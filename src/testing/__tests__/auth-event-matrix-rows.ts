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

const READS_PLATFORM = 'it reads the platform event back'

export const MATRIX: MatrixRow[] = [
  {
    rule: 'append: every field of the record is stored',
    wrongStore: 'via and sessionFamily are not written',
    defects: ['dropsVia'],
    failsIn: 'append.round-trip',
    alsoFails: [
      { name: 'list.filter.session-family', because: 'it reads the family back to filter on it' }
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
      }
    ]
  },
  {
    rule: 'append: the platform plane has the empty tenant',
    wrongStore: 'the empty tenant is written under another name',
    defects: ['platformTenantMangled'],
    failsIn: 'append.platform-row',
    alsoFails: [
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
    alsoFails: [{ name: 'list.filter.ip', because: 'it filters on an address in capitals' }]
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
      { name: 'list.scope.plane', because: 'it lists the tenant and the empty tenant' }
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
  }
]
