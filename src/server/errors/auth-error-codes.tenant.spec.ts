/**
 * @fileoverview Pins the code, the HTTP status and the message of each tenant registry error.
 *
 * The code table is pinned as a whole elsewhere; the status and the message of an entry are not, and
 * a client switches on the status and shows the message. A changed text or status for one of these
 * four fails here.
 *
 * @layer Test
 */

import {
  AUTH_ERROR_CODES,
  AUTH_ERROR_MESSAGES,
  AUTH_ERROR_STATUS,
  type AuthErrorCode
} from './auth-error-codes'

const TENANT_ERRORS: ReadonlyArray<readonly [string, AuthErrorCode, number, string]> = [
  ['TENANT_NOT_FOUND', 'auth.tenant_not_found', 404, 'Tenant not found'],
  ['TENANT_SUSPENDED', 'auth.tenant_suspended', 403, 'Tenant is not active'],
  ['TENANT_CONFLICT', 'auth.tenant_conflict', 409, 'The tenant conflicts with an existing one'],
  [
    'TENANT_REGISTRY_UNAVAILABLE',
    'auth.tenant_registry_unavailable',
    503,
    'Tenant registry temporarily unavailable'
  ]
]

describe('the tenant registry errors', () => {
  it.each(TENANT_ERRORS)('%s has its code, status and message', (name, code, status, message) => {
    expect(AUTH_ERROR_CODES[name as keyof typeof AUTH_ERROR_CODES]).toBe(code)
    expect(AUTH_ERROR_STATUS[code]).toBe(status)
    expect(AUTH_ERROR_MESSAGES[code]).toBe(message)
  })
})
