/**
 * @fileoverview The validation of an event read: every bound, and the filters the store receives.
 *
 * @layer Test
 */

import { AUTH_EVENT_TYPES, AUTH_EVENT_VOCABULARY, AuthException } from '@bymax-one/nest-auth'

import { normalizeEmail } from '../server/utils/normalize-email'
import { normalizeEmailFilter, readEventQuery, readInstant } from './auth-events-admin-input'
import type { EventReadBounds } from './auth-events-admin-input'
import { isMaskedAddress, networkOf } from './auth-events-admin-masked'
import { maskAddress } from './mask-address'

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

  it('refuses a parameter the call only inherits, so the read is never wider than asked', () => {
    const raw = Object.create({ limit: 3 }) as Record<string, unknown>
    Object.assign(raw, BASE)
    expect(refused(raw)).toBe(true)
  })

  it('refuses a non-enumerable accessor on a known key, without calling it', () => {
    let calls = 0
    const raw: Record<string, unknown> = { ...BASE }
    Object.defineProperty(raw, 'userId', {
      get(): string {
        calls += 1
        return 'u1'
      }
    })
    expect(refused(raw)).toBe(true)
    expect(calls).toBe(0)
  })

  it('refuses a non-enumerable key that is not a parameter', () => {
    const raw: Record<string, unknown> = { ...BASE }
    Object.defineProperty(raw, 'tenant', { value: 't1' })
    expect(refused(raw)).toBe(true)
  })

  it('refuses a symbol key', () => {
    expect(refused({ ...BASE, [Symbol('x')]: 1 })).toBe(true)
  })

  it('refuses a getter that lives on the prototype of a class instance, without calling it', () => {
    let calls = 0
    class Dto {
      tenantId = BASE.tenantId
      from = BASE.from
      to = BASE.to
      get userId(): string {
        calls += 1
        return 'u1'
      }
    }
    expect(refused(new Dto())).toBe(true)
    expect(calls).toBe(0)
  })

  it('accepts a class instance whose parameters are own data fields', () => {
    class Dto {
      tenantId = BASE.tenantId
      from = BASE.from
      to = BASE.to
      userId = 'u1'
    }
    expect(readEventQuery(new Dto(), BOUNDS).filter).toEqual({
      from: BASE.from,
      to: BASE.to,
      userId: 'u1'
    })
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
    [
      'a day the calendar lacks',
      { ...BASE, from: '2026-02-30T00:00:00.000Z', to: '2026-03-03T00:00:00.000Z' }
    ],
    [
      'a day the calendar lacks as the end',
      { ...BASE, from: '2026-02-27T00:00:00.000Z', to: '2026-02-30T00:00:00.000Z' }
    ],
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

describe('the lists and keys of a read', () => {
  it.each([
    ['types', new Array(1)],
    ['types', [undefined, 'login_failed']],
    ['reasons', new Array(1)],
    ['reasons', [undefined, 'invalid_credentials']]
  ])('refuses a %s list with a hole or an undefined item', (key, list) => {
    expect(refused({ ...BASE, [key]: list })).toBe(true)
  })

  it('refuses an own accessor key without calling its getter', () => {
    let calls = 0
    const raw = {
      ...BASE,
      get userId(): string {
        calls += 1
        return 'u1'
      }
    }
    expect(refused(raw)).toBe(true)
    expect(calls).toBe(0)
  })

  it('refuses a write-only own accessor, and a key that is only inherited', () => {
    const raw = Object.defineProperty({ ...BASE }, 'email', {
      set(): void {
        // write-only
      },
      enumerable: true
    })
    expect(refused(raw)).toBe(true)
    const inherited = Object.create({ userId: 'u9' }, Object.getOwnPropertyDescriptors(BASE))
    expect(refused(inherited)).toBe(true)
  })
})

describe('readInstant', () => {
  it.each([
    ['2026-12-19T00:00:00Z', '2026-12-19T00:00:00.000Z'],
    ['2026-12-19T00:00:00.5Z', '2026-12-19T00:00:00.500Z'],
    ['2026-12-19T00:00:00.05Z', '2026-12-19T00:00:00.050Z'],
    ['2026-12-19T00:00:00.123Z', '2026-12-19T00:00:00.123Z'],
    ['2026-12-19T23:59:59Z', '2026-12-19T23:59:59.000Z'],
    ['2028-02-29T00:00:00Z', '2028-02-29T00:00:00.000Z']
  ])('reads %s as %s', (value, iso) => {
    expect(readInstant(value)).toBe(Date.parse(iso))
  })

  it.each([
    ['a month the calendar lacks', '2026-13-01T00:00:00Z'],
    ['a day the calendar lacks', '2026-02-30T00:00:00Z'],
    ['the 29th of February of a common year', '2026-02-29T00:00:00Z'],
    ['the 31st of April', '2026-04-31T00:00:00Z'],
    ['hour 24', '2026-12-19T24:00:00Z'],
    ['minute 60', '2026-12-19T00:60:00Z'],
    ['second 60', '2026-12-19T00:00:60Z'],
    ['text before the instant', 'x2026-12-19T00:00:00Z'],
    ['text after the instant', '2026-12-19T00:00:00Zx'],
    ['an expanded year', '+002026-12-19T00:00:00Z'],
    ['a year under 100', '0050-01-01T00:00:00Z']
  ])('refuses %s', (_name, value) => {
    expect(() => readInstant(value)).toThrow(AuthException)
  })
})

describe('the bounds of the filters', () => {
  it('accepts a page size of one', () => {
    expect(readEventQuery({ ...BASE, limit: 1 }, BOUNDS).limit).toBe(1)
  })

  it('accepts every type and every reason at once', () => {
    const reasons = Object.values(AUTH_EVENT_VOCABULARY).flat()
    expect(refused({ ...BASE, types: [...AUTH_EVENT_TYPES] })).toBe(false)
    expect(refused({ ...BASE, reasons: [...new Set(reasons)] })).toBe(false)
  })

  it('refuses a list longer than there are values without reading an item', () => {
    const reads: string[] = []
    const items = new Proxy(
      Array.from({ length: AUTH_EVENT_TYPES.length + 1 }, () => 'login'),
      {
        get(target, key, receiver) {
          if (typeof key === 'string' && /^\d+$/.test(key)) reads.push(key)
          return Reflect.get(target, key, receiver) as unknown
        }
      }
    )
    expect(refused({ ...BASE, types: items })).toBe(true)
    expect(reads).toEqual([])
  })

  it.each([
    ['an email of 254 characters', `${'a'.repeat(248)}@x.com`, false],
    ['an email of 255 characters', `${'a'.repeat(249)}@x.com`, true],
    ['an email with a control character first', '\u0001a@x.com', true],
    ['an email with a control character last', 'a@x.com\u0001', true],
    ['an empty email', '', true]
  ])('reads %s', (_name, email, isRefused) => {
    expect(refused({ ...BASE, email })).toBe(isRefused)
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
  it.each([
    '198.51.100.x',
    '::ffff:198.51.100.x',
    '::FFFF:198.51.100.x',
    '::x',
    '2001::x',
    'DB8::x',
    '2001:db8:…:x',
    '2001:DB8:…:x'
  ])('reads %s as masked', (value) => {
    expect(isMaskedAddress(value)).toBe(true)
  })

  // Scenario: every shape `maskAddress` returns, for compressed and uncompressed IPv6, IPv4 and mapped input.
  // Expected: the reader recognises it, so a row stored masked is kept as it is and never masked a second time.
  it.each([
    '198.51.100.7',
    '::ffff:198.51.100.7',
    '::ffff:c633:6407',
    '::1',
    '1::',
    '2001::abcd:1',
    '2001::1:2:3:4:5:6',
    ':1::2:3',
    'ABCD::1:2',
    '2001:db8::',
    '2001:db8::abcd:1',
    '2001:db8:85a3:0:0:8a2e:370:7334'
  ])('reads the masked form of %s as masked', (address) => {
    expect(isMaskedAddress(maskAddress(address))).toBe(true)
    expect(networkOf(maskAddress(address))).toBe(maskAddress(address))
  })

  it.each(['198.51.100.7', '2001:db8::1', 'unknown', '', 'x', '198.51.100.xx'])(
    'does not read %j as masked',
    (value) => {
      expect(isMaskedAddress(value)).toBe(false)
    }
  )
})
