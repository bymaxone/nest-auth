/**
 * @fileoverview Pins the kinds of email the default provider renders.
 *
 * A kind dropped from the list is a message a host stops receiving without an error. The table is declared `as const`, and Stryker's instrumenter skips every expression under an
 * `as` cast, so the mutation gate generates no mutants for its values; this spec is what holds them.
 * It states the whole value, so a changed, dropped or added entry appears as a diff here and goes
 * through review.
 *
 * @layer Test
 */

import { AUTH_EMAIL_KINDS } from './default-auth-email.provider'

/** The reviewed value. Edit it and `AUTH_EMAIL_KINDS` together, in one change. */
const EXPECTED_EMAIL_KINDS = [
  'passwordResetToken',
  'passwordResetOtp',
  'emailVerificationOtp',
  'passwordChanged',
  'emailChangeVerification',
  'emailChanged',
  'emailChangeCancelled',
  'accountDeletionScheduled',
  'mfaEnabled',
  'mfaDisabled',
  'newSessionAlert',
  'invitation',
  'workspaceInvitation'
]

describe('default-auth-email.provider.kinds', () => {
  it('keeps every value of AUTH_EMAIL_KINDS', () => {
    expect(AUTH_EMAIL_KINDS).toStrictEqual(EXPECTED_EMAIL_KINDS)
  })
})
