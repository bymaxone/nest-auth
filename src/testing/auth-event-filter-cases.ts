/**
 * @fileoverview The conformance cases for the filters of a read: types, reasons, account, address,
 * network address and session family, each compared exactly, combined with AND, absent meaning "all",
 * and applied before the page is cut.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'

import {
  defineCase,
  expectRows,
  expectThat,
  rowOf,
  type AuthEventKitCase
} from './auth-event-case-kit'

/** Two UUIDs that differ in the last character only. */
function closeIds(): [string, string] {
  const base = randomUUID().slice(0, 35)
  return [`${base}0`, `${base}1`]
}

/** The filter cases, in run order. */
export const filterCases: AuthEventKitCase[] = [
  defineCase('list.filter.types', async (kit) => {
    const login = await kit.put({ type: 'login' })
    const logout = await kit.put({ type: 'logout' })
    const register = await kit.put({ type: 'register' })
    const mine = { tenantId: kit.own }
    expectRows(
      await kit.read({ ...mine, types: ['login', 'logout'] }),
      [login, logout],
      'a read of two types returns both and no other'
    )
    expectRows(await kit.read({ ...mine, types: ['register'] }), [register], 'a read of one type')
  }),
  defineCase('list.filter.reasons', async (kit) => {
    const revoked = await kit.put({ type: 'sessions_revoked', reason: 'logout' })
    const locked = await kit.put({ type: 'login_failed', reason: 'locked_out' })
    await kit.put({ type: 'logout', reason: null })
    await kit.put({ type: 'login', reason: null })
    const mine = { tenantId: kit.own }
    expectRows(
      await kit.read({ ...mine, reasons: ['logout'] }),
      [revoked],
      'a reason matches the reason of a row, never its type or a null reason'
    )
    expectRows(
      await kit.read({ ...mine, reasons: ['logout', 'locked_out'] }),
      [revoked, locked],
      'a read of two reasons returns both and no other'
    )
  }),
  defineCase('list.filter.types-and-reasons', async (kit) => {
    const locked = await kit.put({ type: 'login_failed', reason: 'locked_out' })
    await kit.put({ type: 'login_failed', reason: 'invalid_credentials' })
    await kit.put({ type: 'sessions_revoked', reason: 'logout' })
    expectRows(
      await kit.read({
        tenantId: kit.own,
        types: ['login_failed'],
        reasons: ['locked_out', 'logout']
      }),
      [locked],
      'a type and a reason apply together'
    )
  }),
  defineCase('list.filter.user-id', async (kit) => {
    const [first, second] = closeIds()
    const a = await kit.put({ userId: first })
    const b = await kit.put({ userId: second })
    await kit.put({ userId: null })
    const mine = { tenantId: kit.own }
    expectRows(await kit.read({ ...mine, userId: first }), [a], 'a read of one account')
    expectRows(await kit.read({ ...mine, userId: second }), [b], 'a read of a similar account')
  }),
  defineCase('list.filter.email', async (kit) => {
    const base = randomUUID().slice(0, 8)
    const upper = await kit.put({ email: `${base}+A%_@Example.COM` })
    const lower = await kit.put({ email: `${base}+a%_@example.com` })
    await kit.put({ email: `${base}+AXY@Example.COM` })
    const dotted = await kit.put({ email: `${base}.c@x.io` })
    await kit.put({ email: `${base}xc@x.io` })
    await kit.put({ email: null })
    const mine = { tenantId: kit.own }
    expectRows(
      await kit.read({ ...mine, email: `${base}+A%_@Example.COM` }),
      [upper],
      'an address is compared exactly, letter case and `%` and `_` included'
    )
    expectRows(
      await kit.read({ ...mine, email: `${base}+a%_@example.com` }),
      [lower],
      'an address in lower case'
    )
    expectRows(
      await kit.read({ ...mine, email: `${base}.c@x.io` }),
      [dotted],
      'a `.` in an address is a character, not a pattern'
    )
    expectRows(await kit.read({ ...mine, email: '%' }), [], 'a `%` is not a pattern')
  }),
  defineCase('list.filter.ip', async (kit) => {
    const ips = [
      '203.0.113.1',
      '203.0.113.10',
      '203.0.113.x',
      'FE80::ABCD',
      'fe80::abcd',
      'unknown'
    ]
    const sent = []
    for (const ip of ips) sent.push(await kit.put({ ip }))
    for (const row of sent) {
      expectRows(
        await kit.read({ tenantId: kit.own, ip: row.ip }),
        [row],
        `a read of the address "${row.ip}" returns that address only`
      )
    }
  }),
  defineCase('list.filter.session-family', async (kit) => {
    const [first, second] = closeIds()
    const a = await kit.put({ sessionFamily: first })
    const b = await kit.put({ sessionFamily: second })
    await kit.put({ sessionFamily: null })
    const mine = { tenantId: kit.own }
    expectRows(await kit.read({ ...mine, sessionFamily: first }), [a], 'a read of one family')
    expectRows(
      await kit.read({ ...mine, sessionFamily: second }),
      [b],
      'a read of a similar family'
    )
  }),
  defineCase('list.filter.combined', async (kit) => {
    const user = randomUUID()
    const target = await kit.put({ userId: user, ip: '203.0.113.50', type: 'logout' })
    await kit.put({ userId: user, ip: '203.0.113.51', type: 'logout' })
    await kit.put({ userId: randomUUID(), ip: '203.0.113.50', type: 'logout' })
    await kit.put({ userId: user, ip: '203.0.113.50', type: 'login' })
    expectRows(
      await kit.read({ tenantId: kit.own, userId: user, ip: '203.0.113.50', types: ['logout'] }),
      [target],
      'every given filter applies'
    )
  }),
  defineCase('list.filter.absent-means-all', async (kit) => {
    const bare = await kit.put({
      userId: null,
      email: null,
      reason: null,
      sessionFamily: null,
      via: null
    })
    const full = await kit.put()
    expectRows(
      await kit.read({ tenantId: kit.own }),
      [bare, full],
      'a read with no filter returns every row, null fields included'
    )
  }),
  defineCase('list.filter.before-limit', async (kit) => {
    const wanted = await kit.put({ type: 'logout' })
    for (let count = 0; count < 5; count += 1) await kit.put({ type: 'login' })
    const page = await kit.repository.list({
      ...kit.window,
      tenantId: kit.own,
      types: ['logout'],
      limit: 1
    })
    rowOf(page.items, wanted.id, 'the one row of the type, though newer rows of other types exist')
    expectThat(page.items.length === 1, 'a page of limit 1 holds one row')
  })
]
