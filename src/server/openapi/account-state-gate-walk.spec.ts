/**
 * @fileoverview Every route that is not behind an access token has a stated relation to an account
 * whose deletion is scheduled: it refuses it, it never acts on an existing account, or it is
 * deliberately open to it.
 *
 * The routes are read from `conformance/openapi-operation-security.json`, so a route added to a
 * controller fails here until someone says which of the three it is, instead of being forgotten.
 *
 * @layer Test
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

type Disposition =
  /** Reads the account and refuses a scheduled one (pinned by the spec named after the dash). */
  | 'refuses'
  /** Touches no existing account: it creates one, or names none. */
  | 'no-account'
  /** Acts on an existing account on purpose, and the reason says why that is right. */
  | 'open'

const DASHBOARD_PUBLIC: Readonly<Record<string, readonly [Disposition, string]>> = {
  'POST /login': ['refuses', 'login-gate.pending-deletion.spec.ts'],
  'POST /refresh': ['refuses', 'auth.service.spec.ts'],
  'POST /mfa/challenge': ['refuses', 'mfa-record.pending-deletion.spec.ts'],
  'POST /email/change/confirm': ['refuses', 'email-change.service.spec.ts'],
  'GET /oauth/:provider/callback': ['refuses', 'login-gate.pending-deletion.spec.ts'],
  'POST /oauth/:provider/token': ['refuses', 'login-gate.pending-deletion.spec.ts'],
  'POST /logout': ['open', 'ends sessions only; a scheduled account must be able to leave'],
  'POST /password/forgot-password': ['open', 'the way back to a password, needed to cancel'],
  'POST /password/resend-otp': ['open', 'part of the password reset'],
  'POST /password/verify-otp': ['open', 'part of the password reset'],
  'POST /password/reset-password': ['open', 'the way back to a password, needed to cancel'],
  'POST /verify-email': ['open', 'grants no access, and a blocked account is not refused here'],
  'POST /resend-verification': ['open', 'grants no access, and a blocked account is not refused'],
  'POST /register': ['no-account', 'creates an account; an existing address is refused'],
  'POST /invitations/accept': ['no-account', 'creates an account; an existing address is refused'],
  'POST /workspaces/invitations/accept-signup': [
    'no-account',
    'creates an account; an existing address is refused'
  ],
  'POST /workspaces/invitations/preview': ['no-account', 'reads an invitation token only'],
  'GET /oauth/:provider': ['no-account', 'redirects to the provider'],
  'POST /oauth/:provider/nonce': ['no-account', 'issues a nonce, names no account'],
  'GET /capabilities': ['no-account', 'describes the deployment']
}

/** Routes of the platform plane, which has no scheduled deletion. */
const isPlatform = (route: string): boolean => /^(GET|POST) \/platform\//.test(route)

describe('routes outside an access token and a scheduled deletion', () => {
  const artifact = JSON.parse(
    readFileSync(join(__dirname, '../../../conformance/openapi-operation-security.json'), 'utf8')
  ) as { operations: Record<string, string> }
  const credentialFree = Object.entries(artifact.operations)
    .filter(([route, kind]) => !isPlatform(route) && /^(none|optional|refresh)/.test(kind))
    .map(([route]) => route)

  it('classifies every such route, and only those', () => {
    expect([...credentialFree].sort()).toEqual(Object.keys(DASHBOARD_PUBLIC).sort())
  })

  it.each(Object.entries(DASHBOARD_PUBLIC))('%s is %p', (_route, [disposition, why]) => {
    expect(['refuses', 'no-account', 'open']).toContain(disposition)
    expect(why.length).toBeGreaterThan(0)
  })
})
