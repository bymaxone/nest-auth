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
    failsIn: 'append.round-trip'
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
    failsIn: 'append.text-verbatim'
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
  }
]
