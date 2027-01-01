/**
 * Every 403 code that the contract file lists for a refresh route is either one that ends the
 * session or a named exception that says nothing about the credential, so a code added to the
 * file's entry for a refresh route fails here until it is placed. A throw in the refresh service
 * that is never added to the file is not seen here.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { AUTH_ERROR_CODES } from '@bymax-one/nest-auth/shared'

import { TERMINAL_REFRESH_CODES } from '../refreshOutcome'

/** The 403 codes of a refresh route that leave the session alone, and why. */
const NOT_ABOUT_THE_CREDENTIAL: Readonly<Record<string, string>> = {
  [AUTH_ERROR_CODES.UNTRUSTED_ORIGIN]:
    'the origin guard refuses the request; a wrong trustedOrigins must not sign every user out',
  [AUTH_ERROR_CODES.TENANT_SUSPENDED]:
    "the tenant gate refuses the tenant, not the credential; the user's session is still valid"
}

const contract = JSON.parse(
  readFileSync(join(__dirname, '../../../conformance/openapi-operation-errors.json'), 'utf8')
) as { operations: Record<string, Record<string, string[]>> }

describe('the 403 codes of the refresh routes', () => {
  it.each(['POST /refresh', 'POST /platform/refresh'])(
    'places every code of %s in the terminal set or in a named exception',
    (operation) => {
      const codes = contract.operations[operation]?.['403']

      expect(codes?.length ?? 0).toBeGreaterThan(0)
      const unplaced = (codes ?? []).filter(
        (code) => !TERMINAL_REFRESH_CODES.has(code) && !(code in NOT_ABOUT_THE_CREDENTIAL)
      )
      expect(unplaced).toEqual([])
    }
  )

  it('keeps no exception that is also terminal', () => {
    const both = Object.keys(NOT_ABOUT_THE_CREDENTIAL).filter((code) =>
      TERMINAL_REFRESH_CODES.has(code)
    )

    expect(both).toEqual([])
  })
})
