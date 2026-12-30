/**
 * @fileoverview Decides which origin a central-callback sign-in may start on and be handed back to.
 *
 * The scheme and the host come from what the server decided about the request (`req.protocol` and
 * `req.host`, which follow the `trust proxy` setting), never from a header read here.
 *
 * @layer OAuth
 */

import type { LoggerService } from '@nestjs/common'
import type { Request } from 'express'

import type { ResolvedCentralCallback } from '../config/oauth-central-callback-options'
import { logEvent } from '../observability/log-event'
import type { TenantGateService } from '../services/tenant-gate.service'
import { allows, parseAllowedHost } from '../utils/allowed-host'
import { URLOf } from '../utils/captured-builtins'
import { normaliseHost, type NormalisedHost } from '../utils/normalise-host'
import { awaiting, checked, pinned } from '../utils/settle'

/** What the origin rules read from the resolved options. */
export interface OriginRules {
  readonly central: ResolvedCentralCallback
  /** Where a refusal the host's own function causes is logged. */
  readonly logger: Pick<LoggerService, 'log' | 'warn' | 'error'>
  /** Cookies are `Secure`, so an origin over plain http is refused. */
  readonly secureCookies: boolean
  /** What tells whether a registered tenant owns a host; `null` when no gate is wired. */
  readonly tenantGate: Pick<TenantGateService, 'isHostAllowed'> | null
}

/** The default port of an http(s) scheme, or `undefined` for any other text, an inherited member's name included. */
function defaultPortOf(scheme: string): string | undefined {
  if (scheme === 'https') return '443'
  return scheme === 'http' ? '80' : undefined
}

/** The host as written, with its port only when the request had one. */
function hostAsWritten(host: NormalisedHost): string {
  return host.port === null ? host.host : `${host.host}:${host.port}`
}

/** Whether the host's own function allows it; only a strict `true` does, and a failure is a refusal. */
async function askHost(
  ask: (host: string) => boolean | Promise<boolean>,
  logger: OriginRules['logger'],
  host: NormalisedHost
): Promise<boolean> {
  try {
    return (await awaiting(ask(hostAsWritten(host)) as PromiseLike<unknown>)) === true
  } catch {
    // Neither the host nor the error is logged: both come from the host's function and its callers.
    logEvent(logger, 'AUTH_OAUTH_ORIGIN_REFUSED', { reason: 'host_check_failed' })
    return false
  }
}

/**
 * Whether a registered tenant owns the host. Asked only for a host without a port other than the scheme's own:
 * a tenant's address never carries one. A registry failure is a refusal, logged once as `host_check_failed`.
 */
async function ownedByTenant(
  rules: OriginRules,
  host: NormalisedHost,
  defaultPort: string
): Promise<boolean> {
  if (rules.tenantGate === null) return false
  if (host.port !== null && host.port !== defaultPort) return false
  try {
    return await pinned(rules.tenantGate.isHostAllowed(host.host))
  } catch {
    logEvent(rules.logger, 'AUTH_OAUTH_ORIGIN_REFUSED', { reason: 'host_check_failed' })
    return false
  }
}

/** Whether the host may start a flow: it is listed, else the host's own function decides, else the registry does. */
async function admits(
  rules: OriginRules,
  host: NormalisedHost,
  defaultPort: string
): Promise<boolean> {
  const listed = rules.central.allowedHosts.some((entry) => {
    const parsed = parseAllowedHost(entry)
    return parsed !== null && allows(parsed, host, defaultPort)
  })
  if (listed) return true
  // The host's own function, when given, keeps the decision: the registry is not asked behind it.
  const ask = rules.central.isAllowedHost
  if (ask !== undefined) return await pinned(askHost(ask, rules.logger, host))
  return await pinned(ownedByTenant(rules, host, defaultPort))
}

/**
 * Answers the canonical origin (`scheme://host[:port]`, the default port dropped) when the allow-list or the
 * host's function allows it, and `null` otherwise.
 */
export async function vetOrigin(
  rules: OriginRules,
  scheme: string,
  hostText: string
): Promise<string | null> {
  const defaultPort = defaultPortOf(scheme)
  if (defaultPort === undefined || (scheme === 'http' && rules.secureCookies)) return null
  const host = normaliseHost(hostText)
  if (host === null) return null
  if (!(await pinned(admits(rules, host, defaultPort)))) return null
  const port = host.port === null || host.port === defaultPort ? '' : `:${host.port}`
  return checked(`${scheme}://${host.host}${port}`)
}

/** The canonical origin of a request, or `null` when it names none or one that is not allowed. */
export async function originOfRequest(
  req: Pick<Request, 'protocol' | 'host'>,
  rules: OriginRules
): Promise<string | null> {
  return await pinned(vetOrigin(rules, req.protocol, req.host))
}

/**
 * Vets an origin read back from a stored record, so a host removed from the list since the flow began is refused. `null` when refused.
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
