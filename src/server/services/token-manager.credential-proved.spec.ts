/**
 * @fileoverview Pins the marker a credential proof carries.
 *
 * The marker is what lets a later step tell a proven credential from a bare session. The table is declared `as const`, and Stryker's instrumenter skips every expression under an
 * `as` cast, so the mutation gate generates no mutants for its values; this spec is what holds them.
 * It states the whole value, so a changed, dropped or added entry appears as a diff here and goes
 * through review.
 *
 * @layer Test
 */

import { CREDENTIAL_PROVED } from './token-manager.service'

/** The reviewed value. Edit it and `CREDENTIAL_PROVED` together, in one change. */
const EXPECTED_CREDENTIAL_PROVED = { credentialProved: true }

describe('token-manager.credential-proved', () => {
  it('keeps every value of CREDENTIAL_PROVED', () => {
    expect(CREDENTIAL_PROVED).toStrictEqual(EXPECTED_CREDENTIAL_PROVED)
  })
})
