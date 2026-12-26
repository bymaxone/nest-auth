/**
 * @fileoverview The validation of an event read: every bound, and the filters the store receives.
 *
 * @layer Test
 */

import { AuthException } from '@bymax-one/nest-auth'

import { normalizeEmail } from '../server/utils/normalize-email'
import { normalizeEmailFilter, readEventQuery, readInstant } from './auth-events-admin-input'
import type { EventReadBounds } from './auth-events-admin-input'
import { isMaskedAddress, networkOf } from './auth-events-admin-masked'

const BOUNDS: EventReadBounds = {
  maxWindowMs: 7 * 86_400_000,
  maxLimit: 100,
  defaultLimit: 25,
  storeIp: 'full'
}
const BASE = { tenantId: 't1', from: '2026-12-19T00:00:00.000Z', to: '2026-12-21T00:00:00.000Z' }

/** Whether `raw` is refused as a validation error, with no other kind of failure. */
function refused(raw: unknown, bounds: EventReadBounds = BOUNDS): boolean {
  try {
    readEventQuery(raw, bounds)
  } catch (error) {
    if (error instanceof AuthException && error.getStatus() === 400) return true
    throw error
  }
  return false
}

describe('readEventQuery', () => {
  it('reads the window, the default page size and no filter from a bare read', () => {
    const query = readEventQuery(BASE, BOUNDS)
    expect(query).toEqual({
      filter: { from: BASE.from, to: BASE.to },
      limit: 25,
      fromMs: Date.parse(BASE.from),
      toMs: Date.parse(BASE.to),
      tenantId: 't1'
    })
  })

  it('hands every filter to the store in its normal form', () => {
    const query = readEventQuery(
      {
        ...BASE,
        types: ['login_failed', 'login'],
        reasons: ['invalid_credentials'],
        userId: 'u1',
        email: '  User@Example.COM ',
        ip: '198.51.100.7',
        sessionFamily: 'sf',
        plane: 'platform',
        cursor: 'abc',
        limit: 10,
        from: '2026-12-19T00:00:00Z'
      },
      BOUNDS
    )
    expect(query.filter).toEqual({
      from: BASE.from,
      to: BASE.to,
      types: ['login_failed', 'login'],
      reasons: ['invalid_credentials'],
      userId: 'u1',
      email: 'user@example.com',
      ip: '198.51.100.7',
      sessionFamily: 'sf',
      plane: 'platform'
    })
    expect(query).toMatchObject({ cursor: 'abc', limit: 10 })
  })

  it('reads a tenant that is not text as undefined, for the service to refuse', () => {
    expect(readEventQuery({ ...BASE, tenantId: 7 }, BOUNDS).tenantId).toBeUndefined()
  })

  it('does not read a key planted on the prototype', () => {
    const raw = Object.create({ limit: 3 }) as Record<string, unknown>
    Object.assign(raw, BASE)
    expect(readEventQuery(raw, BOUNDS).limit).toBe(25)
  })

  it.each([
    ['null', null],
    ['text', 'x'],
    ['a list', []],
    ['an unknown key', { ...BASE, tenant: 't1' }],
    ['a signal', { ...BASE, signal: undefined }],
    ['no from', { tenantId: 't1', to: BASE.to }],
    ['no to', { tenantId: 't1', from: BASE.from }],
    ['an instant with an offset', { ...BASE, from: '2026-12-19T00:00:00+01:00' }],
    ['an instant with no zone', { ...BASE, from: '2026-12-19T00:00:00' }],
    ['an instant of 4-digit fractions', { ...BASE, from: '2026-12-19T00:00:00.0001Z' }],
    ['a day the calendar lacks', { ...BASE, from: '2026-02-30T00:00:00.000Z' }],
    ['an instant that is a number', { ...BASE, from: 1 }],
    ['an empty window', { ...BASE, to: BASE.from }],
    ['a reversed window', { ...BASE, from: BASE.to, to: BASE.from }],
    ['a window over maxWindowMs', { ...BASE, to: '2026-12-27T00:00:01.000Z' }]
  ])('refuses %s', (_name, raw) => {
    expect(refused(raw)).toBe(true)
  })

  it('accepts a window of exactly maxWindowMs', () => {
    expect(refused({ ...BASE, to: '2026-12-26T00:00:00.000Z' })).toBe(false)
  })

  it.each([
    ['types that are not a list', { types: 'login' }],
    ['no types', { types: [] }],
    ['a type that is not text', { types: [1] }],
    ['a type outside the vocabulary', { types: ['nope'] }],
    ['a repeated type', { types: ['login', 'login'] }],
    ['more types than there are', { types: Array.from({ length: 40 }, (_v, i) => `t${i}`) }],
    ['a reason outside the vocabulary', { reasons: ['nope'] }],
    ['a reason of another type', { types: ['login'], reasons: ['invalid_credentials'] }],
    ['a repeated reason', { reasons: ['invalid_credentials', 'invalid_credentials'] }],
    ['no reasons', { reasons: [] }],
    ['a user that is empty', { userId: '' }],
    ['a user that is not text', { userId: 7 }],
    ['an email that is blank', { email: '   ' }],
    ['an email over 254 characters', { email: `${'a'.repeat(250)}@x.com` }],
    ['a session family with a control character', { sessionFamily: 'a\nb' }],
    ['a plane that does not exist', { plane: 'tenant' }],
    ['an address that is unknown', { ip: 'unknown' }],
    ['an address that is not an address', { ip: 'not-an-ip' }],
    ['an address with a zone', { ip: 'fe80::1%eth0' }],
    ['a limit of zero', { limit: 0 }],
    ['a limit over the ceiling', { limit: 101 }],
    ['a limit that is not whole', { limit: 1.5 }],
    ['a limit that is text', { limit: '5' }],
    ['a cursor over 8306 characters', { cursor: 'c'.repeat(8307) }]
  ])('refuses %s', (_name, extra) => {
    expect(refused({ ...BASE, ...extra })).toBe(true)
  })

  it('accepts a cursor of exactly 8306 characters', () => {
    expect(readEventQuery({ ...BASE, cursor: 'c'.repeat(8306) }, BOUNDS).cursor).toHaveLength(8306)
  })

  it('accepts the largest page size', () => {
    expect(readEventQuery({ ...BASE, limit: 100 }, BOUNDS).limit).toBe(100)
  })

  it('accepts a reason of a requested type, and a reason with no type', () => {
    expect(refused({ ...BASE, types: ['login_failed'], reasons: ['invalid_credentials'] })).toBe(
      false
    )
    expect(refused({ ...BASE, reasons: ['invalid_credentials'] })).toBe(false)
  })

  describe('the address filter', () => {
    it('reduces a host address to its network when the host stores masked addresses', () => {
      const masked = { ...BOUNDS, storeIp: 'masked' } as const
      expect(readEventQuery({ ...BASE, ip: '198.51.100.7' }, masked).filter.ip).toBe('198.51.100.x')
      expect(readEventQuery({ ...BASE, ip: '2001:db8:85a3::1' }, masked).filter.ip).toBe(
        networkOf('2001:db8:85a3::1')
      )
    })

    it('keeps an address that is already masked, under either storage mode', () => {
      expect(readEventQuery({ ...BASE, ip: '198.51.100.x' }, BOUNDS).filter.ip).toBe('198.51.100.x')
      expect(
        readEventQuery({ ...BASE, ip: '198.51.100.x' }, { ...BOUNDS, storeIp: 'masked' }).filter.ip
      ).toBe('198.51.100.x')
    })

    it('keeps an IPv6 host address as given under full storage', () => {
      expect(readEventQuery({ ...BASE, ip: '2001:db8::1' }, BOUNDS).filter.ip).toBe('2001:db8::1')
    })
  })
})

describe('readInstant', () => {
  it('reads an instant with and without fractions of a second', () => {
    expect(readInstant('2026-12-19T00:00:00Z')).toBe(Date.parse('2026-12-19T00:00:00.000Z'))
    expect(readInstant('2026-12-19T00:00:00.5Z')).toBe(Date.parse('2026-12-19T00:00:00.500Z'))
  })

  it('refuses a month the calendar lacks', () => {
    expect(() => readInstant('2026-13-01T00:00:00Z')).toThrow(AuthException)
  })
})

describe('the email normalization', () => {
  it.each(['  USER@Example.COM ', 'a@b.c', '\tMixed.Case@X.org\n', ''])(
    'gives the answer the server gives for %j',
    (input) => {
      expect(normalizeEmailFilter(input)).toBe(normalizeEmail(input))
    }
  )
})

describe('the masked address forms', () => {
  it.each(['198.51.100.x', '::ffff:198.51.100.x', '::x', '2001::x', '2001:db8:…:x'])(
    'reads %s as masked',
    (value) => {
      expect(isMaskedAddress(value)).toBe(true)
    }
  )

  it.each(['198.51.100.7', '2001:db8::1', 'unknown', '', 'x', '198.51.100.xx'])(
    'does not read %j as masked',
    (value) => {
      expect(isMaskedAddress(value)).toBe(false)
    }
  )
})
