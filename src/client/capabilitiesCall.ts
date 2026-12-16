/**
 * The call that reads what a deployment offers before anyone signs in.
 *
 * Layer: client. Given the request helpers as arguments, like `dashboardCalls`, so it does not
 * import the client that composes it.
 */

import { type AuthCapabilities, AuthClientError } from '@bymax-one/nest-auth/shared'

/** What the capabilities calls take. */
export interface CapabilitiesInit {
  /** An aborted `signal` cancels the request. */
  signal?: AbortSignal
}

/** The calls this module adds to the auth client. */
export interface CapabilitiesCall {
  /**
   * What the server offers: which flows are mounted, the code lengths and the password bounds.
   * Public: no session is needed, and none is refreshed. The value is validated only by its
   * `schemaVersion`; the other fields are rendering hints, so the server keeps the authority.
   *
   * @throws {AuthClientError} 502 when the answer is a `304` nothing asked for, or a body whose
   *   `schemaVersion` this client does not read, including one that is not an object.
   */
  getCapabilities(init?: CapabilitiesInit): Promise<AuthCapabilities>
  /**
   * The same value, unless the server still holds the one the caller has.
   *
   * @param etag - The `etag` member of the value already held.
   * @returns `null` when the server answers `304`: the value held is current.
   * @throws {TypeError} When `etag` is not the 64 lowercase hexadecimal characters the server issues.
   */
  getCapabilitiesIfChanged(etag: string, init?: CapabilitiesInit): Promise<AuthCapabilities | null>
}

/** What {@link capabilitiesCall} is built from: the client's own request helpers. */
export interface CapabilitiesCallBase {
  /** GETs a route with the given request init. */
  send: (path: string, init: RequestInit) => Promise<Response>
  /** Reads a JSON answer, or throws the error of a refused one. */
  read: <T>(response: Response) => Promise<T>
}

/** The only schema version this client reads. */
const SCHEMA_VERSION = 1

/** The shape of the tag the server issues: a lowercase hex SHA-256. */
const ETAG = /^[0-9a-f]{64}$/

/** The `If-None-Match` of a known tag. */
function conditional(etag: string): HeadersInit {
  if (!ETAG.test(etag)) {
    throw new TypeError('etag must be the 64 lowercase hexadecimal characters the server issued')
  }
  return { 'If-None-Match': `"${etag}"` }
}

/**
 * The capabilities call over a client's request helpers.
 *
 * @param base - The request helpers.
 * @param route - The capabilities route.
 * @returns The call.
 */
export function capabilitiesCall(base: CapabilitiesCallBase, route: string): CapabilitiesCall {
  const fetchValue = async (
    init: CapabilitiesInit | undefined,
    headers: HeadersInit | undefined
  ): Promise<AuthCapabilities | null> => {
    const response = await base.send(route, {
      method: 'GET',
      signal: init?.signal ?? null,
      ...(headers === undefined ? {} : { headers })
    })
    if (response.status === 304) {
      if (headers !== undefined) return null
      throw new AuthClientError(`Response from ${response.url} was 304 though no tag was sent`, 502)
    }
    const value = await base.read<AuthCapabilities | null>(response)
    if (value?.schemaVersion !== SCHEMA_VERSION) {
      const seen = typeof value?.schemaVersion === 'number' ? ` ${value.schemaVersion}` : ''
      throw new AuthClientError(
        `Response from ${response.url} has a schemaVersion${seen} which this client does not read`,
        502
      )
    }
    return value
  }
  return {
    // `headers` is undefined here, so the answer is never null.
    getCapabilities: async (init) => (await fetchValue(init, undefined)) as AuthCapabilities,
    getCapabilitiesIfChanged: async (etag, init) => fetchValue(init, conditional(etag))
  }
}
