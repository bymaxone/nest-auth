import { AUTH_ERROR_CODES } from '../../errors/auth-error-codes'
import { AuthException } from '../../errors/auth-exception'
import {
  assertTokenType,
  assertValidJti,
  assertValidSub,
  assertValidTenantId
} from './assert-token-type'

/** The error code an `AuthException` carries, or `undefined` when the call does not throw one. */
function thrownCode(call: () => unknown): unknown {
  try {
    call()
  } catch (error) {
    return (error as AuthException).getResponse()
  }
  return undefined
}

describe('assertTokenType', () => {
  // Verifies that no exception is thrown when the payload type matches the expected type exactly.
  it('should not throw when payload.type matches expectedType', () => {
    expect(() => assertTokenType({ type: 'dashboard' }, 'dashboard')).not.toThrow()
  })

  // Verifies that an AuthException is thrown when payload.type does not match the expected type.
  it('should throw TOKEN_INVALID when payload.type does not match', () => {
    expect(() => assertTokenType({ type: 'platform' }, 'dashboard')).toThrow(AuthException)
  })

  // Verifies that a missing type property causes TOKEN_INVALID to be thrown.
  it('should throw TOKEN_INVALID when payload.type is missing', () => {
    expect(() => assertTokenType({}, 'dashboard')).toThrow(AuthException)
  })

  // Verifies that an omitted type property (undefined via missing key) also throws TOKEN_INVALID.
  it('should throw TOKEN_INVALID when payload.type is absent (property missing)', () => {
    // exactOptionalPropertyTypes: use {} (omitted property) instead of { type: undefined }
    expect(() => assertTokenType({}, 'dashboard')).toThrow(AuthException)
  })

  // Verifies that platform tokens pass validation when the expected type is 'platform'.
  it('should not throw for platform type when expectedType is platform', () => {
    expect(() => assertTokenType({ type: 'platform' }, 'platform')).not.toThrow()
  })

  // Verifies that an mfa_challenge token is rejected when a dashboard token is expected.
  it('should throw when mfa_challenge type is used against dashboard', () => {
    expect(() => assertTokenType({ type: 'mfa_challenge' }, 'dashboard')).toThrow(AuthException)
  })
})

describe('assertValidSub', () => {
  // Accepts common legitimate subject shapes: UUIDs, ULIDs, numeric IDs, composite strings.
  it.each([
    'bf9d3a10-5c33-4a72-9f31-83dc7c7e2b44',
    '01ARZ3NDEKTSV4RRFFQ69G5FAV',
    '42',
    'tenant-a:user-123',
    'user@example.com'
  ])('should accept well-formed sub value %p', (value) => {
    expect(() => assertValidSub(value)).not.toThrow()
  })

  // Rejects empty strings — they produce degenerate Redis keys which collapse into a single
  // shared namespace across users.
  it('should throw when sub is an empty string', () => {
    expect(() => assertValidSub('')).toThrow(AuthException)
  })

  // Rejects non-string values — a forged or misconfigured signer emitting `sub` as a
  // number or object would otherwise flow into string-concatenation and produce keys
  // naming `[object Object]`.
  it.each([null, undefined, 42, {}, []])('should throw when sub is %p', (value) => {
    expect(() => assertValidSub(value)).toThrow(AuthException)
  })

  // Rejects pathologically long strings that would bloat Redis key space without
  // carrying legitimate identifier information.
  it('should throw when sub exceeds the 256-character upper bound', () => {
    expect(() => assertValidSub('a'.repeat(257))).toThrow(AuthException)
  })

  // Accepts exactly the upper-bound length — the boundary is inclusive.
  it('should accept sub at exactly the 256-character upper bound', () => {
    expect(() => assertValidSub('a'.repeat(256))).not.toThrow()
  })

  // A subject is the member id of a workspace cursor, which refuses a control character, and the
  // value of a log field: the same refusal a tenant id has, through the same predicate.
  it.each([
    ['NUL', '\u0000'],
    ['LF', '\n'],
    ['DEL', '\u007f'],
    ['the first C1 character', '\u0080'],
    ['the last C1 character', '\u009f']
  ])('should throw TOKEN_INVALID when sub holds %s', (_name, character) => {
    expect(thrownCode(() => assertValidSub(`user${character}1`))).toMatchObject({
      error: { code: AUTH_ERROR_CODES.TOKEN_INVALID }
    })
  })

  // The neighbours of the refused set are ordinary text.
  it.each(['\u0020', '\u007e', '\u00a0'])(
    'should accept sub holding the neighbour of a control character %j',
    (character) => {
      expect(() => assertValidSub(`user${character}1`)).not.toThrow()
    }
  )
})

describe('assertValidTenantId', () => {
  // Accepts the same legitimate identifier shapes as a subject.
  it.each([
    'bf9d3a10-5c33-4a72-9f31-83dc7c7e2b44',
    '01ARZ3NDEKTSV4RRFFQ69G5FAV',
    'acme',
    'tenant-a'
  ])('should accept well-formed tenantId value %p', (value) => {
    expect(() => assertValidTenantId(value)).not.toThrow()
  })

  // Rejects an empty tenant — it would derive a key no read ever wrote and defeat the
  // tenant-binding comparison it feeds.
  it('should throw when tenantId is an empty string', () => {
    expect(() => assertValidTenantId('')).toThrow(AuthException)
  })

  // Rejects non-string values: the payload is only cast, so a token whose tenantId is absent or a
  // number/object must be refused rather than flow into a key or an `undefined` binding compare.
  it.each([null, undefined, 42, {}, []])('should throw when tenantId is %p', (value) => {
    expect(() => assertValidTenantId(value)).toThrow(AuthException)
  })

  // Rejects pathologically long strings, exactly as the subject bound does.
  it('should throw when tenantId exceeds the 256-character upper bound', () => {
    expect(() => assertValidTenantId('a'.repeat(257))).toThrow(AuthException)
  })

  // Accepts exactly the upper-bound length — the boundary is inclusive.
  it('should accept tenantId at exactly the 256-character upper bound', () => {
    expect(() => assertValidTenantId('a'.repeat(256))).not.toThrow()
  })

  // A control character in a tenant id carries a forged log record or a split header, and the
  // cursor codec refuses it as a tie-break, so a tenant the guard admitted could not page.
  it.each([
    ['NUL', '\u0000'],
    ['LF', '\n'],
    ['CR', '\r'],
    ['the last C0 character', '\u001f'],
    ['DEL', '\u007f'],
    ['the first C1 character', '\u0080'],
    ['the last C1 character', '\u009f']
  ])('should throw TOKEN_INVALID when tenantId holds %s', (_name, character) => {
    expect(thrownCode(() => assertValidTenantId(`acme${character}tenant`))).toMatchObject({
      error: { code: AUTH_ERROR_CODES.TOKEN_INVALID }
    })
  })

  // The refused set ends at U+009F and starts at U+0020: its neighbours are ordinary text.
  it.each(['\u0020', '\u007e', '\u00a0', '\u{1F600}'])(
    'should accept tenantId holding the neighbour of a control character %j',
    (character) => {
      expect(() => assertValidTenantId(`acme${character}tenant`)).not.toThrow()
    }
  )
})

describe('assertValidJti', () => {
  const VALID_JTI = 'bf9d3a10-5c33-4a72-9f31-83dc7c7e2b44'

  /**
   * Canonical acceptance — pins every character class and segment-length
   * quantifier in the UUID v4 pattern at once: any mutation that narrows a hex
   * class, negates one, or drops a `{n}` quantifier causes this valid value to
   * be rejected and fails this test.
   */
  it('should accept a well-formed lowercase UUID v4', () => {
    expect(() => assertValidJti(VALID_JTI)).not.toThrow()
  })

  // The pattern is case-insensitive (/i flag) — uppercase UUIDs are valid jti.
  it('should accept a well-formed uppercase UUID v4', () => {
    expect(() => assertValidJti(VALID_JTI.toUpperCase())).not.toThrow()
  })

  /**
   * Leading-anchor enforcement.
   *
   * Pins the `^` anchor: without it, a UUID embedded at the end of a longer
   * string would be accepted, enabling key-shape injection via `rv:${jti}`.
   */
  it('should throw when a valid UUID is preceded by extra characters', () => {
    expect(() => assertValidJti(`zz${VALID_JTI}`)).toThrow(AuthException)
  })

  /**
   * Trailing-anchor enforcement.
   *
   * Pins the `$` anchor: without it, a UUID followed by arbitrary suffix
   * characters would be accepted.
   */
  it('should throw when a valid UUID is followed by extra characters', () => {
    expect(() => assertValidJti(`${VALID_JTI}zz`)).toThrow(AuthException)
  })

  /**
   * Single-position near-misses — each value differs from a valid UUID v4 in
   * exactly one structural element, pinning that segment's length and alphabet.
   */
  it.each([
    ['non-hex char in the first block', 'gf9d3a10-5c33-4a72-9f31-83dc7c7e2b44'],
    ['7-char first block', 'bf9d3a1-5c33-4a72-9f31-83dc7c7e2b44'],
    ['3-char second block', 'bf9d3a10-5c3-4a72-9f31-83dc7c7e2b44'],
    ['version nibble not 4', 'bf9d3a10-5c33-5a72-9f31-83dc7c7e2b44'],
    ['variant nibble not [89ab]', 'bf9d3a10-5c33-4a72-7f31-83dc7c7e2b44'],
    ['11-char final block', 'bf9d3a10-5c33-4a72-9f31-83dc7c7e2b4'],
    ['hyphens removed', 'bf9d3a105c334a729f3183dc7c7e2b44']
  ])('should throw for a malformed jti (%s)', (_label, value) => {
    expect(() => assertValidJti(value)).toThrow(AuthException)
  })

  // Non-string values must be rejected before any Redis key is built from jti.
  it.each([null, undefined, 42, {}, []])('should throw when jti is %p', (value) => {
    expect(() => assertValidJti(value)).toThrow(AuthException)
  })
})
