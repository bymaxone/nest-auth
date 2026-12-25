/**
 * @fileoverview Parity of the enrolment rule across the four places that enforce it: the platform
 * guard, `verifyPlatform`, the ws-ticket issue and the ws-ticket redeem. Each must reach the rule
 * through the one shared function, with the policy read from the options, so a fifth reading of the
 * rule cannot drift from the others unnoticed.
 *
 * @layer Test
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SERVER = join(__dirname, '..')

/** The four enforcement points, the file each lives in and how many times it must call the rule. */
const ROWS = [
  { row: 'guard', file: 'guards/jwt-platform.guard.ts', calls: 1 },
  { row: 'verifyPlatform', file: 'services/auth-token-verifier.service.ts', calls: 1 },
  { row: 'ws-ticket issue and redeem', file: 'services/ws-ticket.service.ts', calls: 1 }
] as const

describe('the platform enrolment rule is read through one function', () => {
  // Scenario: the source of each enforcement point. Expected: it imports the shared function and
  // reads the policy from `options.platform.mfa`, never from a claim of the token.
  it.each(ROWS)(
    '$row calls assertPlatformMfaPolicy with the resolved option',
    ({ file, calls }) => {
      const source = readFileSync(join(SERVER, file), 'utf8')

      expect(source).toContain("from '../utils/platform-mfa-policy'")
      expect(source.match(/assertPlatformMfaPolicy\(/g)).toHaveLength(calls)
      expect(source).toMatch(/assertPlatformMfaPolicy\(\s*this\.options\.platform\.mfa/)
      expect(source).not.toMatch(/mfaEnrollmentRequired/)
    }
  )

  // Scenario: the ws-ticket service enforces on both issue and redeem. Expected: both go through
  // the one private method, so the two rows cannot differ.
  it('ws-ticket issue and redeem share one assertEnrolled', () => {
    const source = readFileSync(join(SERVER, 'services/ws-ticket.service.ts'), 'utf8')

    expect(source.match(/this\.assertEnrolled\(/g)).toHaveLength(2)
  })
})
