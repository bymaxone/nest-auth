/**
 * Walks every route constant the server publishes and fails on one that no client method reaches
 * and that is not on the exemption list below, so a route added to `./shared` cannot ship without
 * a client call or a stated reason.
 *
 * The clients are driven generically: every function of every client is called with placeholder
 * arguments over a recording `authFetch`, and the paths it asks for are compared with the routes.
 */

import {
  AUTH_ACCOUNT_ROUTES,
  AUTH_DASHBOARD_ROUTES,
  AUTH_EMAIL_CHANGE_ROUTES,
  AUTH_INVITATION_ROUTES,
  AUTH_MFA_ROUTES,
  AUTH_OAUTH_ROUTES,
  AUTH_PASSWORD_ROUTES,
  AUTH_PLATFORM_MFA_ROUTES,
  AUTH_PLATFORM_ROUTES,
  AUTH_SESSION_ROUTES,
  AUTH_WORKSPACE_ROUTES
} from '@bymax-one/nest-auth/shared'

import { createAuthClient } from '../createAuthClient'
import type { AuthFetch } from '../createAuthFetch'
import { createIdTokenClient } from '../createIdTokenClient'
import { createMfaClient } from '../createMfaClient'
import { createSessionsClient } from '../createSessionsClient'
import { createWorkspaceClient } from '../createWorkspaceClient'

const BASE = 'https://api.example.test'
// Every parameter of every call gets this value. It is shaped like a session hash because
// `revoke` refuses anything else, and no other call minds.
const PLACEHOLDER = 'ab'.repeat(32)

/** Routes with no client method, each with the reason. */
const EXEMPT: Readonly<Record<string, string>> = {
  [AUTH_DASHBOARD_ROUTES.resendVerification]:
    'added with the resend calls of the verification flow',
  [AUTH_PASSWORD_ROUTES.resendOtp]: 'added with the resend calls of the reset flow',
  [AUTH_OAUTH_ROUTES.callback]: 'the provider redirects the browser here; no script calls it',
  ...Object.fromEntries(
    [
      ...Object.values(AUTH_PLATFORM_ROUTES),
      ...Object.values(AUTH_PLATFORM_MFA_ROUTES),
      ...Object.values(AUTH_EMAIL_CHANGE_ROUTES),
      ...Object.values(AUTH_ACCOUNT_ROUTES),
      ...Object.values(AUTH_INVITATION_ROUTES)
    ].map((route) => [route, 'platform, account and invitation clients are a later stage'])
  )
}

/** Every call of every client, over a recording fetch; returns the paths asked for. */
async function reachedPaths(): Promise<Set<string>> {
  const seen = new Set<string>()
  const authFetch: AuthFetch = (input) => {
    seen.add(String(input).replace(`${BASE}/auth/`, '').replace(/\?.*$/, ''))
    return Promise.resolve(new Response(null, { status: 204 }))
  }
  const config = { baseUrl: BASE, authFetch }
  const clients: object[] = [
    createAuthClient(config),
    createMfaClient(config),
    createSessionsClient(config),
    createWorkspaceClient(config),
    createIdTokenClient(config)
  ]
  for (const client of clients) {
    for (const call of Object.values(client)) {
      if (typeof call !== 'function') continue
      try {
        const out: unknown = call(PLACEHOLDER, PLACEHOLDER, PLACEHOLDER)
        if (typeof out === 'string') seen.add(out.replace(`${BASE}/auth/`, '').replace(/\?.*$/, ''))
        else await Promise.resolve(out).catch(() => undefined)
      } catch {
        // a call that refuses the placeholder has still made its request, or has none to make
      }
    }
  }
  return seen
}

describe('route coverage', () => {
  const groups = {
    AUTH_DASHBOARD_ROUTES,
    AUTH_MFA_ROUTES,
    AUTH_PASSWORD_ROUTES,
    AUTH_SESSION_ROUTES,
    AUTH_OAUTH_ROUTES,
    AUTH_WORKSPACE_ROUTES,
    AUTH_PLATFORM_ROUTES,
    AUTH_PLATFORM_MFA_ROUTES,
    AUTH_EMAIL_CHANGE_ROUTES,
    AUTH_ACCOUNT_ROUTES,
    AUTH_INVITATION_ROUTES
  }

  it('reaches every route that is not exempt, and exempts none that is reached', async () => {
    const reached = await reachedPaths()
    const unreached: string[] = []
    const needlessly: string[] = []
    for (const [group, routes] of Object.entries(groups)) {
      for (const [name, template] of Object.entries(routes)) {
        const path = template.replace(/:[A-Za-z]+/g, PLACEHOLDER)
        const isReached = reached.has(path)
        if (!isReached && !(template in EXEMPT)) unreached.push(`${group}.${name} (${template})`)
        if (isReached && template in EXEMPT) needlessly.push(`${group}.${name} (${template})`)
      }
    }
    expect(unreached).toEqual([])
    expect(needlessly).toEqual([])
  })

  it('exempts only routes that exist', () => {
    const all = new Set<string>(
      Object.values(groups).flatMap((routes) => Object.values<string>(routes))
    )
    expect(Object.keys(EXEMPT).filter((route) => !all.has(route))).toEqual([])
  })
})
