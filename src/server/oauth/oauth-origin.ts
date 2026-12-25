/**
 * @fileoverview Decides which origin a central-callback sign-in may start on and be handed back to.
 *
 * The scheme and the host come from what the server decided about the request (`req.protocol` and
 * `req.host`, which follow the `trust proxy` setting), never from a header read here.
 *
 * @layer OAuth
 */

import type { Request } from 'express'

import type { ResolvedCentralCallback } from '../config/oauth-central-callback-options'
import { allows, parseAllowedHost } from '../utils/allowed-host'
import { URLOf } from '../utils/captured-builtins'
import { normaliseHost, type NormalisedHost } from '../utils/normalise-host'
import { awaiting, checked, pinned } from '../utils/settle'

/** What the origin rules read from the resolved options. */
export interface OriginRules {
  readonly central: ResolvedCentralCallback
  /** Cookies are `Secure`, so an origin over plain http is refused. */
  readonly secureCookies: boolean
}

const DEFAULT_PORTS: Readonly<Record<string, string>> = { http: '80', https: '443' }

/** The host as written, with its port only when the request had one. */
function hostAsWritten(host: NormalisedHost): string {
  return host.port === null ? host.host : `${host.host}:${host.port}`
}

/** Whether the host's own function allows it; only a strict `true` does, and a failure is a refusal. */
async function askHost(rules: OriginRules, host: NormalisedHost): Promise<boolean> {
  const ask = rules.central.isAllowedHost
  if (ask === undefined) return false
  try {
    return (await awaiting(ask(hostAsWritten(host)) as PromiseLike<unknown>)) === true
  } catch {
    return false
  }
}

/**
 * Answers the canonical origin (`scheme://host[:port]`, the default port dropped) when the allow-list or the
 * host's function allows it, and `null` otherwise.
 *
 * @param rules - The central-callback options and the cookie security.
 * @param scheme - `http` or `https`, as the server decided for the request.
 * @param hostText - The host of the request, with an optional port.
 */
export async function vetOrigin(
  rules: OriginRules,
  scheme: string,
  hostText: string
): Promise<string | null> {
  const defaultPort = DEFAULT_PORTS[scheme]
  if (defaultPort === undefined || (scheme === 'http' && rules.secureCookies)) return null
  const host = normaliseHost(hostText)
  if (host === null) return null
  const listed = rules.central.allowedHosts.some((entry) => {
    const parsed = parseAllowedHost(entry)
    return parsed !== null && allows(parsed, host, defaultPort)
  })
  if (!listed && !(await pinned(askHost(rules, host)))) return null
  const port = host.port === null || host.port === defaultPort ? '' : `:${host.port}`
  return checked(`${scheme}://${host.host}${port}`)
}

/**
 * Vets the origin of a request.
 *
 * @returns The canonical origin, or `null` when the request names none or one that is not allowed.
 */
export async function originOfRequest(
  req: Pick<Request, 'protocol' | 'host'>,
  rules: OriginRules
): Promise<string | null> {
  if (typeof req.host !== 'string') return null
  return await pinned(vetOrigin(rules, req.protocol, req.host))
}

/**
 * Vets an origin read back from a stored record, so a host removed from the list since the flow began is refused.
 *
 * @returns The canonical origin, or `null`.
 */
export async function vetStoredOrigin(rules: OriginRules, origin: string): Promise<string | null> {
  let parsed: URL
  try {
    parsed = new URLOf(origin)
  } catch {
    return null
  }
  return await pinned(vetOrigin(rules, parsed.protocol.slice(0, -1), parsed.host))
}
