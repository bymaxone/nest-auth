/**
 * @fileoverview The conformance cases for `append`: every field a record carries comes back as it was
 * stored, nulls and the platform plane's empty tenant included, the record is copied, every type of the
 * vocabulary is accepted, and appends that race are all kept.
 *
 * @layer Testing
 */

import { AUTH_EVENT_USER_AGENT_MAX, AUTH_EVENT_VOCABULARY } from '../server/constants/auth-events'
import type { AuthEventType } from '../server/constants/auth-events'
import {
  expectSameRecord,
  expectThat,
  rowOf,
  together,
  type AuthEventKitCase,
  defineCase
} from './auth-event-case-kit'

/** Every type of the vocabulary with each of its reasons, or `null` for a type that has none. */
function vocabularyPairs(): [AuthEventType, string | null][] {
  const pairs: [AuthEventType, string | null][] = []
  for (const type of Object.keys(AUTH_EVENT_VOCABULARY) as AuthEventType[]) {
    const reasons: readonly string[] = AUTH_EVENT_VOCABULARY[type]
    if (reasons.length === 0) pairs.push([type, null])
    else for (const reason of reasons) pairs.push([type, reason])
  }
  return pairs
}

/** The fields that hold null in the case that keeps them. */
const NULLABLE = ['userId', 'email', 'reason', 'sessionFamily', 'via'] as const

/** The text fields the verbatim case compares. */
const TEXT = ['ip', 'userAgent', 'email'] as const

/** The `append` cases, in run order. */
export const appendCases: AuthEventKitCase[] = [
  defineCase('append.round-trip', async (kit) => {
    const sent = await kit.put({ type: 'login_failed', reason: 'locked_out', via: 'mfa' })
    const got = rowOf(await kit.read({ tenantId: kit.own }), sent.id, 'an appended event')
    expectSameRecord(got, sent)
  }),
  defineCase('append.nulls-kept', async (kit) => {
    const sent = await kit.put({
      type: 'logout',
      userId: null,
      email: null,
      reason: null,
      sessionFamily: null,
      via: null
    })
    const got = rowOf(await kit.read({ tenantId: kit.own }), sent.id, 'an event with nulls')
    expectSameRecord(got, sent, NULLABLE)
  }),
  defineCase('append.platform-row', async (kit) => {
    const sent = await kit.put({ tenantId: '', plane: 'platform', userId: null })
    const got = rowOf(await kit.read({ tenantId: '' }), sent.id, 'an event of the platform plane')
    expectSameRecord(got, sent, ['tenantId', 'plane'])
  }),
  defineCase('append.text-verbatim', async (kit) => {
    const agent = `é ${'x'.repeat(AUTH_EVENT_USER_AGENT_MAX - 5)} ü `
    const sent = [
      await kit.put({ userAgent: agent, ip: 'FE80::ABCD' }),
      await kit.put({ ip: '203.0.113.x', email: 'A+b%_@Example.COM' }),
      await kit.put({ ip: 'unknown', userAgent: '' })
    ]
    expectThat(agent.length === AUTH_EVENT_USER_AGENT_MAX, 'the user agent of the case is 512 long')
    const rows = await kit.read({ tenantId: kit.own })
    for (const record of sent) expectSameRecord(rowOf(rows, record.id, 'an event'), record, TEXT)
  }),
  defineCase('append.copy-in', async (kit) => {
    const sent = kit.event({ type: 'register' })
    const stored = { ...sent }
    await kit.repository.append(sent)
    sent.type = 'logout'
    sent.userAgent = 'changed after append'
    const got = rowOf(await kit.read({ tenantId: kit.own }), stored.id, 'an appended event')
    expectSameRecord(got, stored, ['type', 'userAgent'])
  }),
  defineCase('append.every-type', async (kit) => {
    const sent = []
    for (const [type, reason] of vocabularyPairs()) sent.push(await kit.put({ type, reason }))
    const rows = await kit.read({ tenantId: kit.own })
    for (const record of sent) {
      expectSameRecord(rowOf(rows, record.id, `a ${record.type} event`), record, ['type', 'reason'])
    }
  }),
  defineCase('append.concurrent', async (kit) => {
    const sent = Array.from({ length: 25 }, () => kit.event())
    await together(sent.map((record) => kit.repository.append(record)))
    const rows = await kit.read({ tenantId: kit.own })
    for (const record of sent) rowOf(rows, record.id, 'an event appended together with others')
    expectThat(rows.length === sent.length, `${sent.length} appends must leave ${sent.length} rows`)
  })
]
