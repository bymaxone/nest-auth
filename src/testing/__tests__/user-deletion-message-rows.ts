/**
 * @fileoverview The failure message each broken scheduled-deletion repository draws from the kit, by
 * case: ids and instants a run draws are replaced by tokens. Pinning them fixes the sentence every
 * assertion of the kit says.
 *
 * @layer Testing
 */

import type { Flaw } from './user-deletion-mutations'

/** The message of every case a flaw fails, by flaw and case name. */
export const MESSAGE_ROWS: Readonly<Record<Flaw, Readonly<Record<string, string>>>> = {
  scheduleWritesStatus: {
    'schedule.writes-date-only':
      'scheduling must write the due date and leave the status and the claim mark alone: expected {"status":"active","scheduled":"<at>","started":null}, got {"status":"pending","scheduled":"<at>","started":null}',
    'cancel.clears-date-only':
      'a cancel must clear the date to null, never omit it, and keep the status: expected {"status":"active","scheduled":null,"started":null}, got {"status":"pending","scheduled":null,"started":null}',
    'begin.claims-and-keeps-date': 'a claim must keep the status: expected "active", got "pending"',
    'begin.concurrent-one-winner': 'a claim must keep the status: expected "active", got "pending"'
  },
  scheduleIgnoresTenant: {
    'schedule.tenant-scope':
      'scheduling must not reach another tenant\'s account: expected "not_found", got "scheduled"',
    'cancel.tenant-scope':
      'arranging a scheduled account must answer scheduled: expected "scheduled", got "already_scheduled"',
    'begin.tenant-scope':
      'arranging a scheduled account must answer scheduled: expected "scheduled", got "already_scheduled"'
  },
  scheduleIgnoresStatus: {
    'schedule.status-changed':
      'a stale expected status must answer status_changed: expected "status_changed", got "scheduled"'
  },
  scheduleOverwritesDate: {
    'schedule.first-date-wins':
      'a second schedule must answer already_scheduled: expected "already_scheduled", got "scheduled"',
    'schedule.already-scheduled-before-status':
      'a scheduled row with a stale status must answer already_scheduled, not status_changed: expected "already_scheduled", got "status_changed"',
    'schedule.claimed-row':
      'a claimed row must answer already_scheduled: expected "already_scheduled", got "scheduled"',
    'schedule.concurrent-one-winner':
      'four schedules at once must give exactly one scheduled and three already_scheduled: expected ["already_scheduled","already_scheduled","already_scheduled","scheduled"], got ["scheduled","scheduled","scheduled","scheduled"]'
  },
  scheduleChecksStatusFirst: {
    'schedule.already-scheduled-before-status':
      'a scheduled row with a stale status must answer already_scheduled, not status_changed: expected "already_scheduled", got "status_changed"'
  },
  scheduleClearsClaim: {
    'schedule.claimed-row':
      'scheduling a claimed row: the row must be unchanged: expected {"status":"active","scheduled":"<at>","started":"<at>"}, got {"status":"active","scheduled":"<at>","started":null}'
  },
  scheduleNotFoundIsStatusChanged: {
    'schedule.tenant-scope':
      'scheduling must not reach another tenant\'s account: expected "not_found", got "status_changed"',
    'schedule.not-found':
      'an account the tenant does not hold must answer not_found: expected "not_found", got "status_changed"'
  },
  scheduleChecksThenWrites: {
    'schedule.concurrent-one-winner':
      'four schedules at once must give exactly one scheduled and three already_scheduled: expected ["already_scheduled","already_scheduled","already_scheduled","scheduled"], got ["scheduled","scheduled","scheduled","scheduled"]'
  },
  scheduleTruncatesToDay: {
    'schedule.writes-date-only':
      'scheduling must write the due date and leave the status and the claim mark alone: expected {"status":"active","scheduled":"<at>","started":null}, got {"status":"active","scheduled":"<at>","started":null}',
    'schedule.first-date-wins': 'the first date must be the one kept: expected "<at>", got "<at>"',
    'schedule.claimed-row':
      'arranging a claimed account must answer begun: expected "begun", got "not_scheduled"',
    'schedule.concurrent-one-winner':
      'the stored date must be the winner date: expected "<at>", got "<at>"',
    'cancel.claimed-is-final':
      'arranging a claimed account must answer begun: expected "begun", got "not_scheduled"',
    'begin.claims-and-keeps-date':
      'a claim over the stored date must answer begun: expected "begun", got "not_scheduled"',
    'begin.tenant-scope':
      'arranging a claimed account must answer begun: expected "begun", got "not_scheduled"',
    'begin.repeat-already-begun':
      'arranging a claimed account must answer begun: expected "begun", got "not_scheduled"',
    'begin.date-before-mark':
      'arranging a claimed account must answer begun: expected "begun", got "not_scheduled"',
    'begin.concurrent-one-winner':
      'four claims at once must give exactly one begun and three already_begun: expected ["already_begun","already_begun","already_begun","begun"], got ["not_scheduled","not_scheduled","not_scheduled","not_scheduled"]'
  },
  scheduleOmitsNull: {
    'schedule.writes-date-only':
      'a new account must read back both deletion columns as null, never omitted: expected {"status":"active","scheduled":null,"started":null}, got {"status":"active","scheduled":"omitted","started":null}',
    'cancel.clears-date-only':
      'a cancel must clear the date to null, never omit it, and keep the status: expected {"status":"active","scheduled":null,"started":null}, got {"status":"active","scheduled":"omitted","started":null}',
    'race.cancel-against-begin':
      'a cancel and a claim at once must leave one of [{"answers":{"cancel":"cancelled","begin":"not_scheduled"},"scheduled":null,"claimed":false},{"answers":{"cancel":"in_progress","begin":"begun"},"scheduled":"<at>","claimed":true}], got {"answers":{"cancel":"cancelled","begin":"not_scheduled"},"scheduled":"omitted","claimed":false}: expected true, got false'
  },
  cancelNoop: {
    'cancel.clears-date-only':
      'a cancel must clear the date to null, never omit it, and keep the status: expected {"status":"active","scheduled":null,"started":null}, got {"status":"active","scheduled":"<at>","started":null}',
    'cancel.repeat-not-scheduled':
      'a repeated cancel must answer not_scheduled: expected "not_scheduled", got "cancelled"',
    'begin.after-cancel':
      'a claim for a cleared date must answer not_scheduled: expected "not_scheduled", got "begun"',
    'race.cancel-against-begin':
      'a cancel and a claim at once must leave one of [{"answers":{"cancel":"cancelled","begin":"not_scheduled"},"scheduled":null,"claimed":false},{"answers":{"cancel":"in_progress","begin":"begun"},"scheduled":"<at>","claimed":true}], got {"answers":{"cancel":"cancelled","begin":"begun"},"scheduled":"<at>","claimed":true}: expected true, got false'
  },
  cancelWritesStatus: {
    'cancel.clears-date-only':
      'a cancel must clear the date to null, never omit it, and keep the status: expected {"status":"active","scheduled":null,"started":null}, got {"status":"pending","scheduled":null,"started":null}'
  },
  cancelIgnoresTenant: {
    'cancel.tenant-scope':
      'a cancel must not reach another tenant\'s account: expected "not_found", got "cancelled"'
  },
  cancelRepeatCancelled: {
    'cancel.repeat-not-scheduled':
      'a cancel of an account that was never scheduled must answer not_scheduled: expected "not_scheduled", got "cancelled"'
  },
  cancelAfterClaim: {
    'cancel.claimed-is-final':
      'a cancel after the claim must answer in_progress: expected "in_progress", got "cancelled"',
    'race.cancel-against-begin':
      'a cancel and a claim at once must leave one of [{"answers":{"cancel":"cancelled","begin":"not_scheduled"},"scheduled":null,"claimed":false},{"answers":{"cancel":"in_progress","begin":"begun"},"scheduled":"<at>","claimed":true}], got {"answers":{"cancel":"cancelled","begin":"begun"},"scheduled":null,"claimed":true}: expected true, got false'
  },
  cancelNotFoundIsNotScheduled: {
    'cancel.tenant-scope':
      'a cancel must not reach another tenant\'s account: expected "not_found", got "not_scheduled"',
    'cancel.not-found':
      'an account the tenant does not hold must answer not_found: expected "not_found", got "not_scheduled"'
  },
  cancelOmitsDate: {
    'cancel.clears-date-only':
      'a cancel must clear the date to null, never omit it, and keep the status: expected {"status":"active","scheduled":null,"started":null}, got {"status":"active","scheduled":"omitted","started":null}',
    'race.cancel-against-begin':
      'a cancel and a claim at once must leave one of [{"answers":{"cancel":"cancelled","begin":"not_scheduled"},"scheduled":null,"claimed":false},{"answers":{"cancel":"in_progress","begin":"begun"},"scheduled":"<at>","claimed":true}], got {"answers":{"cancel":"cancelled","begin":"not_scheduled"},"scheduled":"omitted","claimed":false}: expected true, got false'
  },
  cancelChecksThenWrites: {
    'race.cancel-against-begin':
      'a cancel and a claim at once must leave one of [{"answers":{"cancel":"cancelled","begin":"not_scheduled"},"scheduled":null,"claimed":false},{"answers":{"cancel":"in_progress","begin":"begun"},"scheduled":"<at>","claimed":true}], got {"answers":{"cancel":"cancelled","begin":"begun"},"scheduled":null,"claimed":true}: expected true, got false'
  },
  beginIgnoresTenant: {
    'begin.tenant-scope':
      'a claim must not reach another tenant\'s account: expected "not_found", got "begun"'
  },
  beginIgnoresDate: {
    'begin.exact-date':
      'a claim over a later date must answer not_scheduled: expected "not_scheduled", got "begun"',
    'begin.date-before-mark':
      'a claimed row asked with another date must answer not_scheduled, never already_begun: expected "not_scheduled", got "already_begun"',
    'begin.after-cancel':
      'a claim for a cleared date must answer not_scheduled: expected "not_scheduled", got "begun"',
    'race.cancel-against-begin':
      'a cancel and a claim at once must leave one of [{"answers":{"cancel":"cancelled","begin":"not_scheduled"},"scheduled":null,"claimed":false},{"answers":{"cancel":"in_progress","begin":"begun"},"scheduled":"<at>","claimed":true}], got {"answers":{"cancel":"cancelled","begin":"begun"},"scheduled":null,"claimed":true}: expected true, got false'
  },
  beginComparesObjects: {
    'schedule.claimed-row':
      'arranging a claimed account must answer begun: expected "begun", got "not_scheduled"',
    'cancel.claimed-is-final':
      'arranging a claimed account must answer begun: expected "begun", got "not_scheduled"',
    'begin.claims-and-keeps-date':
      'a claim over the stored date must answer begun: expected "begun", got "not_scheduled"',
    'begin.tenant-scope':
      'arranging a claimed account must answer begun: expected "begun", got "not_scheduled"',
    'begin.compares-instants':
      'a new Date holding the stored instant must claim: dates are compared as instants, never as objects: expected "begun", got "not_scheduled"',
    'begin.repeat-already-begun':
      'arranging a claimed account must answer begun: expected "begun", got "not_scheduled"',
    'begin.date-before-mark':
      'arranging a claimed account must answer begun: expected "begun", got "not_scheduled"',
    'begin.concurrent-one-winner':
      'four claims at once must give exactly one begun and three already_begun: expected ["already_begun","already_begun","already_begun","begun"], got ["not_scheduled","not_scheduled","not_scheduled","not_scheduled"]'
  },
  beginRepeatBegun: {
    'begin.repeat-already-begun':
      'a repeated claim with the stored date must answer already_begun: expected "already_begun", got "begun"',
    'begin.concurrent-one-winner':
      'four claims at once must give exactly one begun and three already_begun: expected ["already_begun","already_begun","already_begun","begun"], got ["begun","begun","begun","begun"]'
  },
  beginMarkFirst: {
    'begin.date-before-mark':
      'a claimed row asked with another date must answer not_scheduled, never already_begun: expected "not_scheduled", got "already_begun"'
  },
  beginAfterCancel: {
    'begin.exact-date':
      'a claim on an unscheduled account must answer not_scheduled: expected "not_scheduled", got "begun"',
    'begin.after-cancel':
      'a claim for a cleared date must answer not_scheduled: expected "not_scheduled", got "begun"',
    'race.cancel-against-begin':
      'a cancel and a claim at once must leave one of [{"answers":{"cancel":"cancelled","begin":"not_scheduled"},"scheduled":null,"claimed":false},{"answers":{"cancel":"in_progress","begin":"begun"},"scheduled":"<at>","claimed":true}], got {"answers":{"cancel":"cancelled","begin":"begun"},"scheduled":null,"claimed":true}: expected true, got false'
  },
  beginNotFoundIsNotScheduled: {
    'begin.tenant-scope':
      'a claim must not reach another tenant\'s account: expected "not_found", got "not_scheduled"',
    'begin.not-found':
      'an account the tenant does not hold must answer not_found: expected "not_found", got "not_scheduled"'
  },
  beginChecksThenWrites: {
    'begin.concurrent-one-winner':
      'four claims at once must give exactly one begun and three already_begun: expected ["already_begun","already_begun","already_begun","begun"], got ["begun","begun","begun","begun"]',
    'race.cancel-against-begin':
      'a cancel and a claim at once must leave one of [{"answers":{"cancel":"cancelled","begin":"not_scheduled"},"scheduled":null,"claimed":false},{"answers":{"cancel":"in_progress","begin":"begun"},"scheduled":"<at>","claimed":true}], got {"answers":{"cancel":"cancelled","begin":"begun"},"scheduled":null,"claimed":true}: expected true, got false'
  },
  beginClearsDate: {
    'schedule.claimed-row':
      'a claimed row must answer already_scheduled: expected "already_scheduled", got "scheduled"',
    'begin.claims-and-keeps-date': 'a claim must keep the due date: expected "<at>", got null',
    'begin.repeat-already-begun':
      'a repeated claim with the stored date must answer already_begun: expected "already_begun", got "not_scheduled"',
    'begin.concurrent-one-winner':
      'four claims at once must give exactly one begun and three already_begun: expected ["already_begun","already_begun","already_begun","begun"], got ["begun","not_scheduled","not_scheduled","not_scheduled"]',
    'race.cancel-against-begin':
      'a cancel and a claim at once must leave one of [{"answers":{"cancel":"cancelled","begin":"not_scheduled"},"scheduled":null,"claimed":false},{"answers":{"cancel":"in_progress","begin":"begun"},"scheduled":"<at>","claimed":true}], got {"answers":{"cancel":"in_progress","begin":"begun"},"scheduled":null,"claimed":true}: expected true, got false'
  },
  beginNoMark: {
    'cancel.claimed-is-final':
      'a cancel after the claim must answer in_progress: expected "in_progress", got "cancelled"',
    'begin.claims-and-keeps-date': 'a claim must set the claim mark: expected true, got false',
    'begin.repeat-already-begun':
      'a repeated claim with the stored date must answer already_begun: expected "already_begun", got "begun"',
    'begin.concurrent-one-winner':
      'four claims at once must give exactly one begun and three already_begun: expected ["already_begun","already_begun","already_begun","begun"], got ["begun","begun","begun","begun"]',
    'race.cancel-against-begin':
      'a cancel and a claim at once must leave one of [{"answers":{"cancel":"cancelled","begin":"not_scheduled"},"scheduled":null,"claimed":false},{"answers":{"cancel":"in_progress","begin":"begun"},"scheduled":"<at>","claimed":true}], got {"answers":{"cancel":"cancelled","begin":"begun"},"scheduled":null,"claimed":false}: expected true, got false'
  },
  beginOmitsMark: {
    'cancel.claimed-is-final':
      'a cancel after the claim must answer in_progress: expected "in_progress", got "cancelled"',
    'begin.claims-and-keeps-date': 'a claim must set the claim mark: expected true, got false',
    'begin.repeat-already-begun':
      'a repeated claim with the stored date must answer already_begun: expected "already_begun", got "begun"',
    'begin.concurrent-one-winner':
      'four claims at once must give exactly one begun and three already_begun: expected ["already_begun","already_begun","already_begun","begun"], got ["begun","begun","begun","begun"]',
    'race.cancel-against-begin':
      'a cancel and a claim at once must leave one of [{"answers":{"cancel":"cancelled","begin":"not_scheduled"},"scheduled":null,"claimed":false},{"answers":{"cancel":"in_progress","begin":"begun"},"scheduled":"<at>","claimed":true}], got {"answers":{"cancel":"cancelled","begin":"begun"},"scheduled":null,"claimed":true}: expected true, got false'
  },
  beginAcceptsEarlier: {
    'begin.exact-date':
      'a claim over an earlier date must answer not_scheduled: expected "not_scheduled", got "begun"'
  },
  beginAcceptsLater: {
    'begin.exact-date':
      'a claim over a later date must answer not_scheduled: expected "not_scheduled", got "begun"',
    'begin.date-before-mark':
      'a claimed row asked with another date must answer not_scheduled, never already_begun: expected "not_scheduled", got "already_begun"'
  },
  cancelRefusesBesideAScheduledRow: {
    'cancel.clears-date-only':
      'cancelling a scheduled account must answer cancelled: expected "cancelled", got "not_scheduled"',
    'cancel.tenant-scope':
      'a cancel of the own account must answer cancelled: expected "cancelled", got "not_scheduled"',
    'begin.after-cancel':
      'arranging a cancel must answer cancelled: expected "cancelled", got "not_scheduled"',
    'race.cancel-against-begin':
      'a cancel and a claim at once must leave one of [{"answers":{"cancel":"cancelled","begin":"not_scheduled"},"scheduled":null,"claimed":false},{"answers":{"cancel":"in_progress","begin":"begun"},"scheduled":"<at>","claimed":true}], got {"answers":{"cancel":"not_scheduled","begin":"begun"},"scheduled":"<at>","claimed":true}: expected true, got false'
  },
  cancelTouchesOnRepeat: {
    'cancel.repeat-not-scheduled':
      'a repeated cancel: the row must be unchanged: expected {"status":"active","scheduled":null,"started":null}, got {"status":"touched","scheduled":null,"started":null}'
  },
  scheduleTouchesOtherTenant: {
    'schedule.tenant-scope':
      'scheduling through another tenant: the row must be unchanged: expected {"status":"active","scheduled":null,"started":null}, got {"status":"touched","scheduled":null,"started":null}'
  },
  scheduleTouchesBystander: {
    'schedule.tenant-scope':
      'scheduling must not touch the other tenant row: the row must be unchanged: expected {"status":"active","scheduled":null,"started":null}, got {"status":"touched","scheduled":null,"started":null}',
    'cancel.tenant-scope':
      'arranging a scheduled account must answer scheduled: expected "scheduled", got "status_changed"',
    'begin.tenant-scope':
      'arranging a scheduled account must answer scheduled: expected "scheduled", got "status_changed"'
  },
  scheduleTouchesOnRefusal: {
    'schedule.status-changed':
      'a status_changed answer: the row must be unchanged: expected {"status":"active","scheduled":null,"started":null}, got {"status":"touched","scheduled":null,"started":null}',
    'schedule.first-date-wins':
      'an already_scheduled answer: the row must be unchanged: expected {"status":"active","scheduled":"<at>","started":null}, got {"status":"touched","scheduled":"<at>","started":null}',
    'schedule.already-scheduled-before-status':
      'an already_scheduled answer over a stale status: the row must be unchanged: expected {"status":"active","scheduled":"<at>","started":null}, got {"status":"touched","scheduled":"<at>","started":null}',
    'schedule.claimed-row':
      'scheduling a claimed row: the row must be unchanged: expected {"status":"active","scheduled":"<at>","started":"<at>"}, got {"status":"touched","scheduled":"<at>","started":"<at>"}'
  },
  cancelTouchesOtherTenant: {
    'cancel.tenant-scope':
      'a cancel through another tenant: the row must be unchanged: expected {"status":"active","scheduled":"<at>","started":null}, got {"status":"touched","scheduled":"<at>","started":null}'
  },
  cancelTouchesBystander: {
    'cancel.tenant-scope':
      'a cancel must not touch the other tenant row: the row must be unchanged: expected {"status":"active","scheduled":"<at>","started":null}, got {"status":"touched","scheduled":"<at>","started":null}'
  },
  cancelTouchesOnRefusal: {
    'cancel.repeat-not-scheduled':
      'a cancel of an unscheduled account: the row must be unchanged: expected {"status":"active","scheduled":null,"started":null}, got {"status":"touched","scheduled":null,"started":null}',
    'cancel.claimed-is-final':
      'a cancel after the claim: the row must be unchanged: expected {"status":"active","scheduled":"<at>","started":"<at>"}, got {"status":"touched","scheduled":"<at>","started":"<at>"}'
  },
  cancelAnswersNotScheduled: {
    'cancel.clears-date-only':
      'cancelling a scheduled account must answer cancelled: expected "cancelled", got "not_scheduled"',
    'cancel.tenant-scope':
      'a cancel must not reach another tenant\'s account: expected "not_found", got "not_scheduled"',
    'cancel.claimed-is-final':
      'a cancel after the claim must answer in_progress: expected "in_progress", got "not_scheduled"',
    'cancel.not-found':
      'an account the tenant does not hold must answer not_found: expected "not_found", got "not_scheduled"',
    'begin.after-cancel':
      'arranging a cancel must answer cancelled: expected "cancelled", got "not_scheduled"',
    'race.cancel-against-begin':
      'a cancel and a claim at once must leave one of [{"answers":{"cancel":"cancelled","begin":"not_scheduled"},"scheduled":null,"claimed":false},{"answers":{"cancel":"in_progress","begin":"begun"},"scheduled":"<at>","claimed":true}], got {"answers":{"cancel":"not_scheduled","begin":"begun"},"scheduled":"<at>","claimed":true}: expected true, got false'
  },
  beginTouchesOtherTenant: {
    'begin.tenant-scope':
      'a claim through another tenant: the row must be unchanged: expected {"status":"active","scheduled":"<at>","started":null}, got {"status":"touched","scheduled":"<at>","started":null}'
  },
  beginTouchesBystander: {
    'begin.tenant-scope':
      'a claim must not touch the other tenant row: the row must be unchanged: expected {"status":"active","scheduled":"<at>","started":null}, got {"status":"touched","scheduled":"<at>","started":null}'
  },
  beginTouchesOnRefusal: {
    'begin.exact-date':
      'a claim over a later date: the row must be unchanged: expected {"status":"active","scheduled":"<at>","started":null}, got {"status":"touched","scheduled":"<at>","started":null}',
    'begin.repeat-already-begun':
      'a repeated claim: the row must be unchanged: expected {"status":"active","scheduled":"<at>","started":"<at>"}, got {"status":"touched","scheduled":"<at>","started":"<at>"}',
    'begin.date-before-mark':
      'a claim over another date on a claimed row: the row must be unchanged: expected {"status":"active","scheduled":"<at>","started":"<at>"}, got {"status":"touched","scheduled":"<at>","started":"<at>"}',
    'begin.after-cancel':
      'a claim after a cancel: the row must be unchanged: expected {"status":"active","scheduled":null,"started":null}, got {"status":"touched","scheduled":null,"started":null}',
    'begin.concurrent-one-winner': 'a claim must keep the status: expected "active", got "touched"'
  },
  beginTouchesOnEarlier: {
    'begin.exact-date':
      'a claim over an earlier date: the row must be unchanged: expected {"status":"active","scheduled":"<at>","started":null}, got {"status":"touched","scheduled":"<at>","started":null}'
  },
  beginTouchesOnUnscheduled: {
    'begin.exact-date':
      'a claim on an unscheduled account: the row must be unchanged: expected {"status":"active","scheduled":null,"started":null}, got {"status":"touched","scheduled":null,"started":null}',
    'begin.after-cancel':
      'a claim after a cancel: the row must be unchanged: expected {"status":"active","scheduled":null,"started":null}, got {"status":"touched","scheduled":null,"started":null}'
  }
}
