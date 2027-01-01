/**
 * @fileoverview The validation of a count: the window, the types, `topN`, the keys and the tenants.
 *
 * @layer Test
 */

import { readCountQuery } from './auth-events-admin-count-input'
import type { CountKind } from './auth-events-admin-count-input'

const BOUNDS = {
  maxWindowMs: 7 * 86_400_000,
  types: ['login_failed', 'lockout', 'login'] as const
}
const WINDOW = { from: '2026-12-19T00:00:00.000Z', to: '2026-12-21T00:00:00.000Z' }
const REASON: CountKind = { across: false, byIp: false }
const IP: CountKind = { across: false, byIp: true }
const ACROSS_IP: CountKind = { across: true, byIp: true }

function code(call: () => unknown): number {
  try {
    call()
  } catch (error) {
    return (error as { getStatus(): number }).getStatus()
  }
  return 0
}

describe('readCountQuery', () => {
  it('reads the window as instants and leaves the types open for a count by reason', () => {
    expect(readCountQuery({ tenantId: 't1', ...WINDOW }, BOUNDS, REASON)).toMatchObject({
      from: WINDOW.from,
      to: WINDOW.to,
      fromMs: Date.parse(WINDOW.from),
      toMs: Date.parse(WINDOW.to),
      tenantId: 't1',
      tenantIds: undefined,
      types: undefined
    })
  })

  it('defaults the types of a count by address to the recorded ones of login_failed and lockout', () => {
    expect(readCountQuery({ tenantId: 't1', ...WINDOW }, BOUNDS, IP).types).toEqual([
      'login_failed',
      'lockout'
    ])
    const only = { ...BOUNDS, types: ['lockout', 'login'] as const }
    expect(readCountQuery({ tenantId: 't1', ...WINDOW }, only, IP).types).toEqual(['lockout'])
    const none = { ...BOUNDS, types: ['login'] as const }
    expect(readCountQuery({ tenantId: 't1', ...WINDOW }, none, IP).types).toEqual([])
  })

  it('takes the types the caller names as they are', () => {
    const query = readCountQuery({ tenantId: 't1', ...WINDOW, types: ['login'] }, BOUNDS, IP)
    expect(query.types).toEqual(['login'])
  })

  it('defaults topN to 10 and accepts 1 to 50', () => {
    expect(readCountQuery({ tenantId: 't1', ...WINDOW }, BOUNDS, IP).topN).toBe(10)
    expect(readCountQuery({ tenantId: 't1', ...WINDOW, topN: 1 }, BOUNDS, IP).topN).toBe(1)
    expect(readCountQuery({ tenantId: 't1', ...WINDOW, topN: 50 }, BOUNDS, IP).topN).toBe(50)
  })

  it.each([0, 51, 1.5, -1, '3', Number.NaN, null])('refuses topN %p', (topN) => {
    expect(code(() => readCountQuery({ tenantId: 't1', ...WINDOW, topN }, BOUNDS, IP))).toBe(400)
  })

  it('refuses topN on a count by reason', () => {
    expect(code(() => readCountQuery({ tenantId: 't1', ...WINDOW, topN: 3 }, BOUNDS, REASON))).toBe(
      400
    )
  })

  it.each([
    ['from after to', { from: WINDOW.to, to: WINDOW.from }],
    ['from equal to to', { from: WINDOW.from, to: WINDOW.from }],
    ['a window over maxWindowMs', { from: '2026-12-01T00:00:00.000Z', to: WINDOW.to }],
    ['an offset that is not Z', { from: '2026-12-19T00:00:00+00:00', to: WINDOW.to }],
    ['an instant the calendar lacks', { from: '2026-02-30T00:00:00.000Z', to: WINDOW.to }],
    ['no window', {}],
    ['an unknown type', { ...WINDOW, types: ['nope'] }],
    ['a repeated type', { ...WINDOW, types: ['lockout', 'lockout'] }],
    ['an empty list of types', { ...WINDOW, types: [] }],
    ['types that are not a list', { ...WINDOW, types: 'lockout' }],
    ['a key that is not a parameter', { ...WINDOW, reasons: ['x'] }],
    ['a limit', { ...WINDOW, limit: 5 }],
    ['tenantIds on a count of one tenant', { ...WINDOW, tenantIds: ['t1'] }]
  ])('refuses %s', (_name, extra) => {
    expect(code(() => readCountQuery({ tenantId: 't1', ...extra }, BOUNDS, IP))).toBe(400)
  })

  it.each([null, 'x', [], 3])('refuses the parameters %p', (raw) => {
    expect(code(() => readCountQuery(raw, BOUNDS, REASON))).toBe(400)
  })

  it('leaves a tenant that is not text as undefined for the actor check to refuse, and refuses a key it only inherits', () => {
    expect(readCountQuery({ tenantId: 5, ...WINDOW }, BOUNDS, REASON).tenantId).toBeUndefined()
    expect(
      readCountQuery({ tenantId: undefined, ...WINDOW }, BOUNDS, REASON).tenantId
    ).toBeUndefined()
    Object.defineProperty(Object.prototype, 'tenantId', { value: 'planted', configurable: true })
    try {
      expect(code(() => readCountQuery({ ...WINDOW }, BOUNDS, REASON))).toBe(400)
    } finally {
      delete (Object.prototype as { tenantId?: string }).tenantId
    }
  })

  it('reads the tenants of a count across tenants, and refuses tenantId, repeats and bad ids', () => {
    expect(
      readCountQuery({ ...WINDOW, tenantIds: ['a', 'b'] }, BOUNDS, ACROSS_IP).tenantIds
    ).toEqual(['a', 'b'])
    expect(readCountQuery({ ...WINDOW }, BOUNDS, ACROSS_IP).tenantIds).toBeUndefined()
    for (const tenantIds of [
      [],
      ['a', 'a'],
      [''],
      [1],
      'a',
      Array.from({ length: 51 }, (_, i) => `t${i}`)
    ]) {
      expect(code(() => readCountQuery({ ...WINDOW, tenantIds }, BOUNDS, ACROSS_IP))).toBe(400)
    }
    expect(code(() => readCountQuery({ ...WINDOW, tenantId: 't1' }, BOUNDS, ACROSS_IP))).toBe(400)
  })
})
