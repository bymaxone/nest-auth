/**
 * Walks every route constant the server publishes and fails on one that no client method reaches,
 * or that more than one reaches, and that is not on the exemption list below, so a route added to
 * `./shared` cannot ship without exactly one client call or a stated reason.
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

import { createAccountClient } from '../createAccountClient'
import { createAuthClient } from '../createAuthClient'
import type { AuthFetch } from '../createAuthFetch'
import { createIdTokenClient } from '../createIdTokenClient'
import { createInvitationClient } from '../createInvitationClient'
import { createPlatformAuthClient } from '../createPlatformAuthClient'
import { createMfaClient } from '../createMfaClient'
import { createSessionsClient } from '../createSessionsClient'
import { createWorkspaceClient } from '../createWorkspaceClient'
import { createMemoryTokenStore } from '../tokenStore'

const BASE = 'https://api.example.test'
// Every parameter of every call gets this value. It is shaped like a session hash because
// `revoke` refuses anything else, and no other call minds.
const PLACEHOLDER = 'ab'.repeat(32)

/** Routes with no client method, each with the reason. */
const EXEMPT: Readonly<Record<string, string>> = {
  [AUTH_OAUTH_ROUTES.callback]: 'the provider redirects the browser here; no script calls it',
  ...Object.fromEntries(
    [AUTH_PLATFORM_ROUTES.revokeAllSessions, ...Object.values(AUTH_PLATFORM_MFA_ROUTES)].map(
      (route) => [route, 'the platform sessions and MFA client is a later stage']
    )
  )
}

/**
 * The one verb and route two named methods may reach together, keyed `VERB template`, with the
 * reason. A third method, or the same two on another verb, is still reported.
 */
const SHARED: Readonly<Record<string, { callers: readonly string[]; reason: string }>> = {
  [`GET ${AUTH_DASHBOARD_ROUTES.capabilities}`]: {
    callers: ['auth.getCapabilities', 'auth.getCapabilitiesIfChanged'],
    reason: 'getCapabilitiesIfChanged is the conditional read of the same resource'
  }
}

/** The path a request or an entry URL asks for, without the base and the query. */
const pathOf = (url: string): string => url.replace(`${BASE}/auth/`, '').replace(/\?.*$/, '')

/**
 * Calls every function of every client over a recording fetch.
 *
 * @param build - Makes the clients over the recording fetch.
 * @returns The names of the methods that asked for each verb and path, keyed `VERB path`.
 */
async function callersOf(
  build: (config: { baseUrl: string; authFetch: AuthFetch }) => Record<string, object>
): Promise<Map<string, string[]>> {
  const callers = new Map<string, string[]>()
  let current = ''
  const note = (verb: string, path: string): void => {
    const key = `${verb} ${path}`
    callers.set(key, [...(callers.get(key) ?? []), current])
  }
  const authFetch: AuthFetch = (input, init) => {
    note(init?.method ?? 'GET', pathOf(String(input)))
    return Promise.resolve(new Response(null, { status: 204 }))
  }
  for (const [clientName, client] of Object.entries(build({ baseUrl: BASE, authFetch }))) {
    for (const [name, call] of Object.entries(client)) {
      if (typeof call !== 'function') continue
      current = `${clientName}.${name}`
      try {
        const out: unknown = call(PLACEHOLDER, PLACEHOLDER, PLACEHOLDER)
        if (typeof out === 'string') note('GET', pathOf(out))
        else await Promise.resolve(out).catch(() => undefined)
      } catch {
        // a call that refuses the placeholder has still made its request, or has none to make
      }
    }
  }
  return callers
}

/**
 * The platform client, which takes a token store rather than an `authFetch`: its transport is the
 * global `fetch`, replaced here by the recording one. The store holds a pair so `refresh` has a
 * token to send.
 */
function platformClient(config: { baseUrl: string; authFetch: AuthFetch }): object {
  globalThis.fetch = (input, init) => config.authFetch(input as string, init)
  return createPlatformAuthClient({
    baseUrl: config.baseUrl,
    tokenStore: createMemoryTokenStore({ accessToken: 'access', refreshToken: 'refresh' })
  })
}

/** The real clients, over the given configuration. */
const realClients = (config: {
  baseUrl: string
  authFetch: AuthFetch
}): Record<string, object> => ({
  platform: platformClient(config),
  auth: createAuthClient(config),
  mfa: createMfaClient(config),
  sessions: createSessionsClient(config),
  account: createAccountClient(config),
  invitation: createInvitationClient(config),
  workspace: createWorkspaceClient(config),
  idToken: createIdTokenClient(config)
})

/** The methods that reach a route, by verb. */
function reachedBy(
  callers: ReadonlyMap<string, readonly string[]>,
  template: string
): Map<string, string[]> {
  const path = template.replace(/:[A-Za-z]+/g, PLACEHOLDER)
  const byVerb = new Map<string, string[]>()
  for (const [key, who] of callers) {
    if (key.slice(key.indexOf(' ') + 1) === path) {
      byVerb.set(key.slice(0, key.indexOf(' ')), [...new Set(who)])
    }
  }
  return byVerb
}

/**
 * What is wrong with the route table: the routes no method reaches, the ones more than one method
 * reaches with the same verb, and the exemptions that are not needed.
 */
function problemsOf(
  callers: ReadonlyMap<string, readonly string[]>,
  groups: Readonly<Record<string, Readonly<Record<string, string>>>>
): { unreached: string[]; shared: string[]; needlessly: string[] } {
  const found = { unreached: [] as string[], shared: [] as string[], needlessly: [] as string[] }
  for (const [group, routes] of Object.entries(groups)) {
    for (const [name, template] of Object.entries(routes)) {
      const byVerb = reachedBy(callers, template)
      const label = `${group}.${name} (${template})`
      if (byVerb.size === 0 && !(template in EXEMPT)) found.unreached.push(label)
      if (byVerb.size > 0 && template in EXEMPT) found.needlessly.push(label)
      for (const [verb, who] of byVerb) {
        const allowed = SHARED[`${verb} ${template}`]?.callers ?? []
        if (who.length > 1 && [...who].sort().join() !== [...allowed].sort().join()) {
          found.shared.push(`${verb} ${label}: ${who.join(', ')}`)
        }
      }
    }
  }
  return found
}

describe('route coverage', () => {
  const realFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = realFetch
  })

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

  it('reaches every route that is not exempt, by exactly one method, and exempts none that is reached', async () => {
    expect(problemsOf(await callersOf(realClients), groups)).toEqual({
      unreached: [],
      shared: [],
      needlessly: []
    })
  })

  it('reports a route that two methods call', async () => {
    const twice = (config: { baseUrl: string; authFetch: AuthFetch }): Record<string, object> => ({
      ...realClients(config),
      extra: {
        again: () => config.authFetch(`${BASE}/auth/${AUTH_MFA_ROUTES.disable}`, { method: 'POST' })
      }
    })
    const { shared } = problemsOf(await callersOf(twice), groups)
    expect(shared).toEqual([expect.stringContaining('mfa.disable, extra.again')])
  })

  it('reports a third method on a route that two may share', async () => {
    const thrice = (config: { baseUrl: string; authFetch: AuthFetch }): Record<string, object> => ({
      ...realClients(config),
      extra: {
        again: () =>
          config.authFetch(`${BASE}/auth/${AUTH_DASHBOARD_ROUTES.capabilities}`, { method: 'GET' })
      }
    })
    const { shared } = problemsOf(await callersOf(thrice), groups)
    expect(shared).toEqual([expect.stringContaining('extra.again')])
  })

  it('reports the two methods that may share a route when they use another verb', async () => {
    const posted = (config: { baseUrl: string; authFetch: AuthFetch }): Record<string, object> => {
      const post = (): Promise<Response> =>
        config.authFetch(`${BASE}/auth/${AUTH_DASHBOARD_ROUTES.capabilities}`, { method: 'POST' })
      return {
        ...realClients(config),
        auth: { getCapabilities: post, getCapabilitiesIfChanged: post }
      }
    }
    const { shared } = problemsOf(await callersOf(posted), groups)
    expect(shared).toEqual([
      expect.stringMatching(/^POST .*: auth\.getCapabilities, auth\.getCapabilitiesIfChanged$/)
    ])
  })

  it('shares only routes that exist', () => {
    const all = new Set<string>(
      Object.values(groups).flatMap((routes) => Object.values<string>(routes))
    )
    expect(Object.keys(SHARED).filter((key) => !all.has(key.slice(key.indexOf(' ') + 1)))).toEqual(
      []
    )
  })

  it('exempts only routes that exist', () => {
    const all = new Set<string>(
      Object.values(groups).flatMap((routes) => Object.values<string>(routes))
    )
    expect(Object.keys(EXEMPT).filter((route) => !all.has(route))).toEqual([])
  })
})
