/**
 * @fileoverview Tests for the pending-setup parsers: every malformed payload is refused with the
 * opaque MFA_SETUP_REQUIRED an absent one gets, and only a payload that is not JSON at all is
 * recorded, exactly once.
 */

import { Logger } from '@nestjs/common'

import { parsePlainRecoveryCodes, parseSetupData } from './mfa-setup-data'
import { expectEvent } from '../__tests__/log-events'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'

/** Runs `parse` and returns the error code it refused with, failing the test if it returned. */
function refusalCodeOf(parse: () => unknown): string {
  let thrown: unknown
  try {
    parse()
  } catch (e) {
    thrown = e
  }
  expect(thrown).toBeInstanceOf(AuthException)
  return ((thrown as AuthException).getResponse() as { error: { code: string } }).error.code
}

const VALID_RECORD = {
  encryptedSecret: 'iv:tag:ct',
  hashedCodes: ['digest-1', 'digest-2'],
  encryptedPlainCodes: 'iv:tag:ct'
}

describe('mfa-setup-data', () => {
  let logger: Logger
  let warnSpy: jest.SpyInstance

  beforeEach(() => {
    logger = new Logger('test')
    warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    warnSpy.mockRestore()
  })

  describe('parseSetupData', () => {
    // Scenario: a well-formed record. Expected: returned as parsed, with nothing logged.
    it('should return a well-formed record without logging', () => {
      expect(parseSetupData(JSON.stringify(VALID_RECORD), logger)).toEqual(VALID_RECORD)
      expect(warnSpy).not.toHaveBeenCalled()
    })

    // Scenario: a stored value that is not JSON. Expected: MFA_SETUP_REQUIRED, and the event
    // recorded exactly once: the refusal is opaque, so the event is the operator's only trace.
    it('should refuse a payload that is not JSON and record it once', () => {
      expect(refusalCodeOf(() => parseSetupData('{not-json', logger))).toBe(
        AUTH_ERROR_CODES.MFA_SETUP_REQUIRED
      )
      expect(warnSpy).toHaveBeenCalledTimes(1)
      expectEvent(warnSpy, 'AUTH_MFA_SETUP_PAYLOAD_INVALID', { kind: 'setup' })
    })

    // Scenario: JSON that parses to something other than a record: null, a primitive, an array,
    // or an object missing or mistyping a field. Expected: the same MFA_SETUP_REQUIRED, not a
    // TypeError from a field read, and nothing logged, since the payload did parse.
    it.each([
      ['null', 'null'],
      ['a number', '42'],
      ['a string', '"record"'],
      ['an array', '[]'],
      [
        'a record without hashed codes',
        JSON.stringify({ ...VALID_RECORD, hashedCodes: undefined })
      ],
      ['a record with a non-string secret', JSON.stringify({ ...VALID_RECORD, encryptedSecret: 1 })]
    ])('should refuse %s without logging', (_label, raw) => {
      expect(refusalCodeOf(() => parseSetupData(raw, logger))).toBe(
        AUTH_ERROR_CODES.MFA_SETUP_REQUIRED
      )
      expect(warnSpy).not.toHaveBeenCalled()
    })
  })

  describe('parsePlainRecoveryCodes', () => {
    // Scenario: a decrypted array of strings. Expected: returned as parsed, with nothing logged.
    it('should return a list of string codes without logging', () => {
      expect(parsePlainRecoveryCodes('["a","b"]', logger)).toEqual(['a', 'b'])
      expect(warnSpy).not.toHaveBeenCalled()
    })

    // Scenario: a decrypted value that is not JSON. Expected: MFA_SETUP_REQUIRED, and the event
    // recorded exactly once under its own kind.
    it('should refuse a payload that is not JSON and record it once', () => {
      expect(refusalCodeOf(() => parsePlainRecoveryCodes('not-json', logger))).toBe(
        AUTH_ERROR_CODES.MFA_SETUP_REQUIRED
      )
      expect(warnSpy).toHaveBeenCalledTimes(1)
      expectEvent(warnSpy, 'AUTH_MFA_SETUP_PAYLOAD_INVALID', { kind: 'recovery_codes' })
    })

    // Scenario: JSON that is not a list of strings. Expected: MFA_SETUP_REQUIRED, nothing logged.
    it.each([
      ['null', 'null'],
      ['an object', '{}'],
      ['a list with a non-string code', '["a",1]']
    ])('should refuse %s without logging', (_label, raw) => {
      expect(refusalCodeOf(() => parsePlainRecoveryCodes(raw, logger))).toBe(
        AUTH_ERROR_CODES.MFA_SETUP_REQUIRED
      )
      expect(warnSpy).not.toHaveBeenCalled()
    })
  })
})
