/**
 * @fileoverview The failure message of the cursor and row-shape assertions that one altered answer of a correct store reaches, where the alteration is a cursor of a given length or a row field left undefined. Spec-only data, replayed by `auth-event-conformance.answers.spec.ts`.
 *
 * @layer Testing
 */

import type { AnswerRow } from './auth-event-answer-rows-read'

const CURSOR_SMALL =
  'a cursor is not empty and has at most 1,024 characters, whatever the read asked for'
const NOT_LAST = 'a page that is not the last has a cursor'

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
  }
]
