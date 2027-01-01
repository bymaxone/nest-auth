/**
 * The call that asks whether a tenant owns a host, before anyone signs in.
 *
 * Layer: client. Given the route composer and the body reader as arguments, like
 * `capabilitiesCall`, so it does not import the client that composes it.
 */

import { AuthClientError } from '@bymax-one/nest-auth/shared'

import { attachTimeout } from './createAuthFetch'

/** What the probe takes. */
export interface TenantProbeInit {
  /** An aborted `signal` cancels the request, as does the client's `timeout`. */
  signal?: AbortSignal
}

/** The server's answer to a probe. */
export interface TenantProbeResult {
  /** Whether a tenant owns the host, whatever its status. */
  exists: boolean
}

/** The call this module adds to the auth client. */
export interface TenantProbeCall {
  /**
   * Whether a tenant owns `host`: a public question, asked with no cookie and no `Authorization`
   * header, and never answered by a refresh. The route exists only when the server mounts it
   * (`controllers.tenantProbe`), and answers `404` otherwise.
   *
   * @param host - The host name to ask about, as the browser shows it.
   * @param init - An optional abort signal. The request is also cut off after the client's `timeout`
   *   (`0` sets no bound), and the answer body is read inside that bound.
   * @returns `{ exists }`.
   * @throws {AuthClientError} The server's own error when it refuses, for example
   *   `auth.tenant_registry_unavailable` (503) when the registry cannot answer; 502 when the
   *   answer is not an object with a boolean `exists`.
   */
  probeTenant(host: string, init?: TenantProbeInit): Promise<TenantProbeResult>
}

/** What {@link tenantProbeCall} is built from: the client's own helpers. */
export interface TenantProbeCallBase {
  /** Turns a route into the whole request URL. */
  url: (path: string) => string
  /** Reads a JSON answer, or throws the error of a refused one. */
  read: <T>(response: Response) => Promise<T>
  /** The client's request timeout in milliseconds; `0` sets none. */
  timeoutMs: number
}

/**
 * The tenant probe over a client's helpers.
 *
 * The request goes to `fetch` itself and not through the client's wrapper: the wrapper attaches
 * the session cookie or the bearer token and answers a `401` with a refresh, and a probe is a
 * public question that must carry neither.
 *
 * The call honours the client's `timeout`, combined with the caller's `signal`: either one aborts it.
 *
 * @param base - The route composer, the body reader and the timeout.
 * @param route - The probe route.
 * @returns The call.
 */
export function tenantProbeCall(base: TenantProbeCallBase, route: string): TenantProbeCall {
  return {
    probeTenant: async (host, init): Promise<TenantProbeResult> => {
      const attempt = attachTimeout(
        { method: 'GET', credentials: 'omit', signal: init?.signal ?? null },
        base.timeoutMs
      )
      try {
        const response = await fetch(
          base.url(`${route}?host=${encodeURIComponent(host)}`),
          attempt.init
        )
        const value = await base.read<{ exists?: unknown } | null>(response)
        if (typeof value?.exists !== 'boolean') {
          throw new AuthClientError(
            `Response from ${response.url} is not a tenant probe answer (exists must be a boolean)`,
            502
          )
        }
        return { exists: value.exists }
      } finally {
        attempt.cleanup()
      }
    }
  }
}
