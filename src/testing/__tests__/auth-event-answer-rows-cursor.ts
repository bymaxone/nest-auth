/**
 * @fileoverview The failure message of the page, cursor and row-shape assertions that one altered answer of a correct store reaches, where the alteration is a cursor of a given length, a row field left undefined, an extra row of no event, or a count raised by one. Spec-only data, replayed by `auth-event-conformance.answers.spec.ts`.
 *
 * @layer Testing
 */

import type { AnswerRow } from './auth-event-answer-rows-read'

const CURSOR_SMALL =
  'a cursor is not empty and has at most 1,024 characters, whatever the read asked for'
const NOT_LAST = 'a page that is not the last has a cursor'
const COUNTS_AFTER_PURGE = 'counts reflect a purge: one event is left'

/** The paging cases' failure messages, one per altered answer. */
export const CURSOR_ANSWERS: readonly AnswerRow[] = [
  { name: 'list.page.cursor-small', at: { call: 2, kind: 'cursor:empty' }, message: CURSOR_SMALL },
  { name: 'list.page.cursor-small', at: { call: 2, kind: 'cursor:1025' }, message: CURSOR_SMALL },
  {
    name: 'list.row-shape',
    at: { call: 1, kind: 'first:id:undef' },
    message: 'a returned row has the twelve fields of an event and no other, none undefined'
  },
  {
    name: 'list.page.last-page-has-no-cursor',
    at: { call: 5, kind: 'field:nextCursor:null' },
    message: NOT_LAST
  },
  {
    name: 'list.page.cursor-survives-append',
    at: { call: 6, kind: 'field:nextCursor:null' },
    message: NOT_LAST
  },
  {
    name: 'list.page.cursor-survives-purge',
    at: { call: 5, kind: 'field:nextCursor:null' },
    message: NOT_LAST
  },
  {
    name: 'list.page.limit',
    at: { call: 5, kind: 'field:nextCursor:null' },
    message: 'a page of limit 2 is full'
  },
  {
    name: 'list.page.limit',
    at: { call: 6, kind: 'field:nextCursor:null' },
    message: 'a page of limit 1 is full'
  },
  {
    name: 'list.page.limit',
    at: { call: 7, kind: 'cursor:1024' },
    message: 'a page over every row holds all'
  },
  {
    name: 'list.page.last-page-has-no-cursor',
    at: { call: 5, kind: 'cursor:1024' },
    message: 'the last page holds the final rows and no cursor, and no empty page follows'
  },
  {
    name: 'list.page.empty',
    at: { call: 0, kind: 'any-row' },
    message: 'a window with no event answers an empty page and no cursor'
  },
  {
    name: 'list.copy-out',
    at: { call: 2, kind: 'any-row' },
    message: 'changing a row or the array a read returned changes nothing stored'
  },
  { name: 'purge.reads-agree', at: { call: 3, kind: 'dup-rows' }, message: COUNTS_AFTER_PURGE },
  {
    name: 'purge.reads-agree',
    at: { call: 3, kind: 'first:count:num' },
    message: COUNTS_AFTER_PURGE
  },
  {
    name: 'purge.reads-agree',
    at: { call: 4, kind: 'first:count:num' },
    message: COUNTS_AFTER_PURGE
  }
]
