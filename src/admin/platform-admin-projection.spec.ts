/**
 * @fileoverview The parameter readers and the row projections of the platform administrator service:
 * every shape they refuse and every value they copy.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'

import { readCreateInput, readPlatformId, readPlatformPage } from './platform-admin-input'
import {
  readAdministrator,
  readAdministratorCounts,
  readAdministratorPage
} from './platform-admin-rows'

const HIERARCHY = { SUPER: ['SUPPORT'], SUPPORT: [] as string[] }
const ROW = {
  id: 'p1',
  email: 'a@b.co',
  name: 'A',
  role: 'SUPER',
  status: 'active',
  mfaEnabled: true,
  lastLoginAt: new Date(5),
  createdAt: new Date(0),
  updatedAt: new Date(9)
}
const POLICY = { blockedStatuses: ['suspended'], mfaRequired: false }

function codeOf(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return ((error as AuthException).getResponse() as { error: { code: string } }).error.code
  }
  return 'no refusal'
}

describe('readPlatformPage', () => {
  /** Each shape that is not a page request is `auth.validation`. */
  it.each([
    [null],
    [[]],
    ['x'],
    [{ query: 5 }],
    [{ query: '' }],
    [{ query: 'q'.repeat(129) }],
    [{ cursor: 5 }],
    [{ cursor: 'c'.repeat(4097) }],
    [{ statuses: [] }],
    [{ limit: 0 }]
  ])('refuses %j', (raw) => {
    expect(codeOf(() => readPlatformPage(raw))).toBe(AUTH_ERROR_CODES.VALIDATION)
  })

  /** An inherited parameter is neither read nor dropped: the request is refused. */
  it('refuses an inherited parameter', () => {
    const inherited = Object.create({ limit: 1000, query: 'x' }) as object
    expect(codeOf(() => readPlatformPage(inherited))).toBe(AUTH_ERROR_CODES.VALIDATION)
  })

  /** A full request is copied as given. */
  it('keeps every filter', () => {
    expect(readPlatformPage({ query: 'q', statuses: ['a'], cursor: 'c', limit: 100 })).toEqual({
      query: 'q',
      statuses: ['a'],
      cursor: 'c',
      limit: 100
    })
  })
})

describe('readPlatformPage bounds', () => {
  /** The limits are inclusive: the longest cursor and the longest status list still pass. */
  it('accepts the longest cursor and status list, and keeps an absent cursor absent', () => {
    const cursor = 'c'.repeat(4096)
    const statuses = Array.from({ length: 10 }, (_, i) => `s${i}`)
    expect(readPlatformPage({ cursor, statuses })).toEqual({ cursor, statuses, limit: 25 })
    expect(Object.hasOwn(readPlatformPage({}), 'cursor')).toBe(false)
    expect(codeOf(() => readPlatformPage({ cursor: `${cursor}c` }))).toBe(
      AUTH_ERROR_CODES.VALIDATION
    )
    expect(codeOf(() => readPlatformPage({ statuses: [...statuses, 's'] }))).toBe(
      AUTH_ERROR_CODES.VALIDATION
    )
  })
})

describe('readCreateInput e-mail length', () => {
  const base = { name: 'Nn', password: 'p', role: 'SUPPORT' }
  const label = 'b'.repeat(63)
  // 64 is the longest local part the syntax check takes, so the last label carries the length.
  const sized = (last: number): string =>
    `${'a'.repeat(64)}@${label}.${label}.${'c'.repeat(last)}.com`

  /** 254 characters is the longest address `IsEmail` takes, and the sign-in takes up to 255; one more is refused. */
  it('takes 254 characters and refuses 255', () => {
    const exact = sized(57)
    const over = sized(58)
    expect(exact).toHaveLength(254)
    expect(readCreateInput({ ...base, email: exact }, HIERARCHY).email).toBe(exact)
    expect(codeOf(() => readCreateInput({ ...base, email: over }, HIERARCHY))).toBe(
      AUTH_ERROR_CODES.VALIDATION
    )
  })
})

describe('readPlatformId and readCreateInput', () => {
  it('refuses an id that is not text, and an input that is not an object', () => {
    expect(codeOf(() => readPlatformId('p1'))).toBe(AUTH_ERROR_CODES.VALIDATION)
    expect(codeOf(() => readPlatformId({ id: 5 }))).toBe(AUTH_ERROR_CODES.VALIDATION)
  })

  /** The e-mail is trimmed and lower-cased as the platform sign-in does, and bounded. */
  it('normalises the e-mail and refuses a long or malformed one', () => {
    const base = { name: 'Nn', password: 'p', role: 'SUPPORT' }
    expect(readCreateInput({ ...base, email: ' A@B.Co ' }, HIERARCHY).email).toBe('a@b.co')
    for (const email of ['a b@c.de', 'no-at', `${'a'.repeat(251)}@b.co`, 5]) {
      expect(codeOf(() => readCreateInput({ ...base, email }, HIERARCHY))).toBe(
        AUTH_ERROR_CODES.VALIDATION
      )
    }
  })
})

describe('readCreateInput unpaired surrogates', () => {
  /**
   * Regression for the audit: the sign-in pipe refuses a lone surrogate in any string, so an account
   * stored with one could never sign in. The e-mail check must also not throw a raw URIError.
   */
  it.each([
    ['e-mail', { email: 'a\uD800@b.co', name: 'Nn', password: 'p', role: 'SUPPORT' }],
    ['password', { email: 'a@b.co', name: 'Nn', password: 'pa\uDC00ss', role: 'SUPPORT' }]
  ])('refuses an unpaired surrogate in the %s as auth.validation', (_name, input) => {
    expect(codeOf(() => readCreateInput(input, HIERARCHY))).toBe(AUTH_ERROR_CODES.VALIDATION)
  })

  it('keeps a paired surrogate in the password', () => {
    const input = { email: 'a@b.co', name: 'Nn', password: 'pass\u{1F600}word', role: 'SUPPORT' }
    expect(readCreateInput(input, HIERARCHY).password).toBe('pass\u{1F600}word')
  })
})

describe('readAdministrator', () => {
  /** The view holds only the safe fields, with dates as ISO strings. */
  it('projects a row', () => {
    expect(readAdministrator({ ...ROW, passwordHash: 'x', extra: 1 }, POLICY)).toEqual({
      id: 'p1',
      email: 'a@b.co',
      name: 'A',
      role: 'SUPER',
      status: 'active',
      mfaEnabled: true,
      isBlocked: false,
      mfaEnrollmentRequired: false,
      lastLoginAt: new Date(5).toISOString(),
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(9).toISOString()
    })
  })

  /** A missing name is empty; dates may arrive as strings or numbers. */
  it('tolerates a missing name and non-Date instants', () => {
    const view = readAdministrator(
      {
        ...ROW,
        name: undefined,
        createdAt: 0,
        lastLoginAt: undefined
      },
      POLICY
    )
    expect(view).toMatchObject({
      name: '',
      lastLoginAt: null,
      createdAt: new Date(0).toISOString()
    })
  })

  /** A row that is not what the contract says is `auth.internal`, never a half view. */
  it.each([
    [null],
    [{ ...ROW, id: '' }],
    [{ ...ROW, mfaEnabled: 'no' }],
    [{ ...ROW, createdAt: null }],
    [{ ...ROW, updatedAt: null }],
    [{ ...ROW, updatedAt: undefined }],
    [{ ...ROW, createdAt: 'not a date' }]
  ])('faults on %j', (row) => {
    expect(codeOf(() => readAdministrator(row, POLICY))).toBe(AUTH_ERROR_CODES.INTERNAL)
  })
})

describe('readAdministrator policy fields', () => {
  /** `isBlocked` compares case-insensitively against `blockedStatuses`, as the sign-in gate does. */
  it.each([
    ['suspended', true],
    ['SUSPENDED', true],
    ['active', false]
  ])('reports status %s as isBlocked %s', (status, expected) => {
    expect(readAdministrator({ ...ROW, status }, POLICY).isBlocked).toBe(expected)
  })

  /** One matching entry among several is enough: a blocked status need not equal every entry. */
  it('reports a status isBlocked when it matches only one of several blocked statuses', () => {
    const policy = { ...POLICY, blockedStatuses: ['banned', 'Suspended'] }

    expect(readAdministrator({ ...ROW, status: 'suspended' }, policy).isBlocked).toBe(true)
    expect(readAdministrator({ ...ROW, status: 'active' }, policy).isBlocked).toBe(false)
  })

  /** Enrolment is demanded only when the plane requires a factor and none is enrolled. */
  it.each([
    [true, false, true],
    [true, true, false],
    [false, false, false],
    [false, true, false]
  ])('mfaRequired %s with mfaEnabled %s gives %s', (mfaRequired, mfaEnabled, expected) => {
    const view = readAdministrator({ ...ROW, mfaEnabled }, { ...POLICY, mfaRequired })
    expect(view.mfaEnrollmentRequired).toBe(expected)
  })
})

describe('readAdministratorPage and readAdministratorCounts', () => {
  it.each([[null], [{ items: 'x' }], [{ items: [], nextCursor: 5 }], [{ items: [null] }]])(
    'faults on the page %j',
    (answer) => {
      expect(codeOf(() => readAdministratorPage(answer, 5, POLICY))).toBe(AUTH_ERROR_CODES.INTERNAL)
    }
  )

  /** A page may be exactly as long as the limit, and a count may be zero. */
  it('accepts a page at the limit and a zero count', () => {
    const items = [ROW, ROW]
    expect(readAdministratorPage({ items, nextCursor: null }, 2, POLICY).items).toHaveLength(2)
    expect(
      readAdministratorPage({ items: [], nextCursor: undefined }, 2, POLICY).nextCursor
    ).toBeNull()
    expect(readAdministratorCounts({ total: 0, byStatus: { a: 0 }, byRole: {} }).total).toBe(0)
  })

  /** The failure that is not already an AuthException travels as the cause, so the logs can name it. */
  it('keeps the original failure as the cause', () => {
    try {
      readAdministratorPage(null, 5, POLICY)
    } catch (error) {
      expect((error as AuthException).cause).toBeInstanceOf(TypeError)
      return
    }
    throw new Error('no refusal')
  })

  it('treats a missing cursor as the last page', () => {
    expect(readAdministratorPage({ items: [] }, 5, POLICY)).toEqual({ items: [], nextCursor: null })
  })

  it.each([
    [null],
    [{ total: -1, byStatus: {}, byRole: {} }],
    [{ total: 1.5, byStatus: {}, byRole: {} }],
    [{ total: 1, byStatus: null, byRole: {} }],
    [{ total: 1, byStatus: { a: 'x' }, byRole: {} }]
  ])('faults on the counts %j', (answer) => {
    expect(codeOf(() => readAdministratorCounts(answer))).toBe(AUTH_ERROR_CODES.INTERNAL)
  })
})
