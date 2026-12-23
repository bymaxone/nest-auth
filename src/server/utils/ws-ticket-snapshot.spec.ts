/**
 * @fileoverview The optional expiry and the plane of a stored WebSocket ticket. The required fields are covered
 * through `redeemWsTicket` in `auth-redis.service.spec.ts`.
 *
 * @layer Test
 */

import type { WsTicketSnapshot } from '../interfaces/ws-ticket.interface'
import { isWsTicketSnapshot, wsTicketPlane } from './ws-ticket-snapshot'

const required = {
  sub: 'u',
  role: 'r',
  status: 's',
  mfaEnabled: false,
  mfaVerified: false,
  jti: 'j',
  epoch: 0
}

describe('isWsTicketSnapshot and exp', () => {
  // `exp` is additive, so a record with it and a record without it are both tickets.
  it.each([
    ['no exp', {}],
    ['an exp of 0', { exp: 0 }],
    ['an exp in seconds', { exp: 1_700_000_900 }]
  ])('accepts a record with %s', (_label, extra) => {
    expect(isWsTicketSnapshot({ ...required, ...extra })).toBe(true)
  })

  it.each([
    ['a string', '9'],
    ['negative', -1],
    ['fractional', 1.5],
    ['null', null]
  ])('refuses a record whose exp is %s', (_label, exp) => {
    expect(isWsTicketSnapshot({ ...required, exp })).toBe(false)
  })
})

describe('isWsTicketSnapshot and plane', () => {
  // Scenario: the two planes and none. Expected: each is a ticket. Why: another backend writes none.
  it.each([['dashboard'], ['platform'], [undefined]])('accepts a plane of %p', (plane) => {
    expect(isWsTicketSnapshot({ ...required, plane })).toBe(true)
  })

  // Scenario: a plane that is not one of the two. Expected: not a ticket.
  it.each([['admin'], [''], [1], [null]])('refuses a plane of %p', (plane) => {
    expect(isWsTicketSnapshot({ ...required, plane })).toBe(false)
  })
})

describe('wsTicketPlane', () => {
  const of = (extra: Partial<WsTicketSnapshot>): WsTicketSnapshot => ({
    ...required,
    ...extra
  })

  // Scenario: a record that agrees with itself, or an older one with a tenant. Expected: its plane.
  it.each([
    ['dashboard with a tenant', { plane: 'dashboard', tenantId: 't' }, 'dashboard'],
    ['no plane with a tenant', { tenantId: 't' }, 'dashboard'],
    ['platform with no tenant', { plane: 'platform' }, 'platform']
  ] as const)('names the plane of %s', (_label, extra, expected) => {
    expect(wsTicketPlane(of(extra))).toBe(expected)
  })

  // Scenario: a record that cannot say, or contradicts itself. Expected: no plane.
  it.each([
    ['no plane and no tenant', {}],
    ['no plane and an empty tenant', { tenantId: '' }],
    ['dashboard and no tenant', { plane: 'dashboard' }],
    ['dashboard and an empty tenant', { plane: 'dashboard', tenantId: '' }],
    ['platform with a tenant', { plane: 'platform', tenantId: 't' }],
    ['platform with an empty tenant', { plane: 'platform', tenantId: '' }]
  ] as const)('names no plane for %s', (_label, extra) => {
    expect(wsTicketPlane(of(extra))).toBeUndefined()
  })
})
