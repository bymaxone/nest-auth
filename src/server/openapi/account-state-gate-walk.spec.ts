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

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

type Disposition =
  /** Reads the account and refuses a scheduled one; the entry names the spec that pins it. */
  | 'refuses'
  /** Touches no existing account: it creates one, or names none. */
  | 'no-account'
  /** Acts on an existing account on purpose, and the reason says why that is right. */
  | 'open'

/** Goes through `handleCallback` and `signInWithIdToken`, the two services behind the OAuth routes. */
const OAUTH_SPEC = 'src/server/oauth/oauth.service.pending-deletion.spec.ts'

/** The central callback and the handoff that follows it: the callback, then the redemption that re-reads the row. */
const CENTRAL_OAUTH_SPEC = 'src/server/oauth/oauth.service.central.pending-deletion.spec.ts'

const DASHBOARD_PUBLIC: Readonly<Record<string, readonly [Disposition, string]>> = {
  'POST /login': ['refuses', 'src/server/utils/login-gate.pending-deletion.spec.ts'],
  'POST /refresh': ['refuses', 'src/server/services/auth.service.pending-deletion.spec.ts'],
  'POST /mfa/challenge': ['refuses', 'src/server/services/mfa-record.pending-deletion.spec.ts'],
  'POST /email/change/confirm': [
    'refuses',
    'src/server/services/email-change.pending-deletion.spec.ts'
  ],
  'GET /oauth/:provider/callback': ['refuses', OAUTH_SPEC],
  'POST /oauth/:provider/token': ['refuses', OAUTH_SPEC],
  'GET /oauth/handoff': ['refuses', CENTRAL_OAUTH_SPEC],
  'POST /account/delete/cancel': [
    'open',
    'withdraws the scheduled deletion on purpose, after the holder proves the account'
  ],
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
  'GET /capabilities': ['no-account', 'describes the deployment'],
  'GET /tenants/probe': [
    'no-account',
    'answers whether a tenant exists for a host, names no account'
  ]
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

  const refusing = Object.entries(DASHBOARD_PUBLIC).filter(([, [kind]]) => kind === 'refuses')

  it.each(refusing)(
    '%s names a spec that exists and names the pending-deletion code',
    (_route, [, specPath]) => {
      const file = join(__dirname, '../../..', specPath)
      expect(existsSync(file)).toBe(true)
      expect(readFileSync(file, 'utf8')).toMatch(
        /account_pending_deletion|ACCOUNT_PENDING_DELETION/
      )
    }
  )

  it('gives every route that is not refused a reason', () => {
    const others = Object.entries(DASHBOARD_PUBLIC).filter(([, [kind]]) => kind !== 'refuses')
    for (const [, [, why]] of others) expect(why.length).toBeGreaterThan(10)
  })
})
