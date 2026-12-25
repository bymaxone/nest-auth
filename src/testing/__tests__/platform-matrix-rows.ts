/**
 * @fileoverview The rows of the platform user port matrix: a rule the port states, a wrong store, and the case
 * that must reject it. Spec-only; shared by the matrix spec and the check that every case has a broken store.
 *
 * @layer Testing
 */

import type { Defect } from './broken-platform-store'

/** One rule sentence of the port, a store that breaks it, and the case that must say so. */
export interface MatrixRow {
  rule: string
  wrongStore: string
  defects: Defect[]
  failsIn: string
}

export const MATRIX: MatrixRow[] = [
  {
    rule: 'list: (createdAt DESC, id DESC) order, each account once across the pages',
    wrongStore: 'a keyset on createdAt alone: a tie that straddles a page boundary is dropped',
    defects: ['keysetOnTimeOnly'],
    failsIn: 'read.list-tie-across-pages'
  },
  {
    rule: 'list: a row carries none of passwordHash, mfaSecret, mfaRecoveryCodes',
    wrongStore: 'full rows whenever a query or a statuses filter is set',
    defects: ['fullRowsWhenFiltered'],
    failsIn: 'read.list-safe-when-filtered'
  },
  {
    rule: 'list: a page holds `limit` rows unless it is the last',
    wrongStore: 'the filter is applied after the LIMIT, so matches behind newer rows are missed',
    defects: ['filterAfterTheLimit'],
    failsIn: 'read.list-filter-before-limit'
  },
  {
    rule: 'create: the check and the write are one atomic step, the address compared ignoring case',
    wrongStore: 'a pre-check, then a unique index that tells letter cases apart',
    defects: ['caseSensitiveIndex'],
    failsIn: 'write.create-concurrent-spellings'
  },
  {
    rule: 'updateRole, updateStatusGuarded: the last-holder check is one atomic step with the write, across both methods',
    wrongStore: 'a lock apart for each write method',
    defects: ['separateLocks'],
    failsIn: 'write.concurrent.role-and-status-share-the-guard'
  },
  {
    rule: 'updateRole: the pair is compared in the atomic step, so one of two equal writes answers role_changed',
    wrongStore: 'the pair is compared, then the write is made without comparing again',
    defects: ['pairOutsideTheStep'],
    failsIn: 'write.concurrent.one-account-demoted-twice'
  },
  {
    rule: 'updateStatusGuarded: the pair is compared in the atomic step, so one of two equal writes answers status_changed',
    wrongStore: 'the pair is compared, then the write is made without comparing again',
    defects: ['pairOutsideTheStep'],
    failsIn: 'write.concurrent.one-account-blocked-twice'
  },
  {
    rule: 'updateRole: every status in blockedStatuses is blocked',
    wrongStore: 'only blockedStatuses[0] is honoured',
    defects: ['firstBlockedStatusOnly'],
    failsIn: 'write.role.every-blocked-status'
  },
  {
    rule: 'updateStatusGuarded: every status in blockedStatuses is blocked',
    wrongStore: 'only blockedStatuses[0] is honoured',
    defects: ['firstBlockedStatusOnly'],
    failsIn: 'write.status.every-blocked-status'
  }
]
