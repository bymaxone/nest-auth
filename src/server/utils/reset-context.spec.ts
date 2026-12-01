/**
 * @fileoverview Specs for the stored reset context's shape check.
 *
 * @layer Utils
 */

import type { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { storedResetRecord } from '../services/__tests__/reset-record-fixtures'
import { parseResetContext } from './reset-context'

const logger = { warn: jest.fn() } as unknown as Logger

describe('parseResetContext', () => {
  // The contract's four fields are strings, and each is checked on its own: a record that is
  // right in three and wrong in one is not a record the service wrote.
  it.each([
    ['userId', 42],
    ['email', 42],
    ['tenantId', 42],
    ['passwordFingerprint', 42]
  ])('refuses a record whose %s is not a string', (field, value) => {
    expect(() => parseResetContext(storedResetRecord({ [field]: value }), logger)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          error: expect.objectContaining({ code: AUTH_ERROR_CODES.PASSWORD_RESET_TOKEN_INVALID })
        })
      })
    )
  })

  // The same four, absent: refused, not read as a missing value.
  it.each(['userId', 'email', 'tenantId', 'passwordFingerprint'])(
    'refuses a record with no %s',
    (field) => {
      const record = JSON.parse(storedResetRecord()) as Record<string, unknown>
      delete record[field]

      expect(() => parseResetContext(JSON.stringify(record), logger)).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            error: expect.objectContaining({ code: AUTH_ERROR_CODES.PASSWORD_RESET_TOKEN_INVALID })
          })
        })
      )
    }
  )

  // A well-formed record reads back whole, the empty fingerprint included.
  it('reads a well-formed record', () => {
    expect(parseResetContext(storedResetRecord(), logger)).toStrictEqual({
      userId: 'u1',
      email: 'user@example.com',
      tenantId: 'tenant1',
      passwordFingerprint: ''
    })
  })
})
