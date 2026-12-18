/**
 * @fileoverview The signing keys of one ID-token provider, fetched from the provider's fixed JWKS URL and cached.
 *
 * The URL is a constant of the provider, never a value of the token: `jku`, `x5u` and `jwk` in a token's header
 * are never read, so no token can name the keys it is checked with. The fetch is bounded in time and in size and
 * follows no redirect, the cache is bounded in entries and in age, and a key id the cache does not hold refetches
 * the document at most once per refetch interval, so a stream of tokens with invented key ids cannot turn the
 * library into a request amplifier against the provider. A fetch that fails answers `503 auth.service_unavailable`.
 *
 * @layer Service
 */

import { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../../errors/auth-error-codes'
import { AuthException } from '../../errors/auth-exception'
import { logEvent } from '../../observability/log-event'
import { parseJson } from '../../utils/captured-builtins'
import { describeChannelStatus } from '../../utils/describe-error'
import {
  PinnedAll,
  awaiting,
  checked,
  markHandled,
  pinned,
  started,
  withDeadline
} from '../../utils/settle'
import type { Settled } from '../../utils/settle'
import type { IdTokenProvider } from './id-token-jwt'

/** One entry of a JWKS document, as the provider published it; its fields are checked when a token names it. */
export type JwkEntry = Readonly<Record<string, unknown>>

/** The limits of one client. Every field has a default; tests shorten them. */
export interface JwksClientLimits {
  /** How long one fetch may take, body included, in milliseconds. Default 5 000. */
  readonly timeoutMs?: number
  /** The largest document accepted, in bytes. Default 65 536. */
  readonly maxBytes?: number
  /** The most keys a document may list; a document with more is refused. Default 32. */
  readonly maxKeys?: number
  /** How long a fetched document is used before it is fetched again, in milliseconds. Default one hour. */
  readonly ttlMs?: number
  /** The shortest time between two fetches, in milliseconds, whatever the tokens name. Default 60 000. */
  readonly refetchIntervalMs?: number
}

/** A fetched document: the entries by key id, and when it was fetched. */
interface KeySet {
  readonly keys: ReadonlyMap<string, JwkEntry>
  readonly fetchedAt: number
}

/** Parses a JWKS document into its entries by key id, refusing anything that is not one. */
function parseKeySet(text: string, maxKeys: number): KeySet {
  const document = parseJson(text) as { keys?: unknown } | null
  if (typeof document !== 'object' || document === null || !Array.isArray(document.keys)) {
    throw new Error('jwks: not a key set')
  }
  const entries: unknown[] = document.keys
  if (entries.length > maxKeys) throw new Error('jwks: too many keys')
  const keys = new Map<string, JwkEntry>()
  for (const entry of entries) {
    if (typeof entry !== 'object' || entry === null) continue
    const kid = (entry as JwkEntry).kid
    // The first entry of a key id wins: a document listing one id twice cannot swap the key a cached id resolves to.
    if (typeof kid === 'string' && kid.length > 0 && !keys.has(kid)) {
      keys.set(kid, entry as JwkEntry)
    }
  }
  return { keys, fetchedAt: Date.now() }
}

/**
 * The cached JWKS of one provider.
 *
 * @example
 * ```typescript
 * const keys = new JwksClient('google', 'https://www.googleapis.com/oauth2/v3/certs')
 * const entry = await keys.findKey(kid) // undefined: no such key, even after the one refetch allowed
 * ```
 */
@PinnedAll()
export class JwksClient {
  private readonly logger = new Logger('JwksClient')
  private readonly timeoutMs: number
  private readonly maxBytes: number
  private readonly maxKeys: number
  private readonly ttlMs: number
  private readonly refetchIntervalMs: number
  #set: KeySet | null = null
  #attemptedAt = -Infinity
  #pending: Promise<Settled<KeySet>> | null = null

  /**
   * @param provider - The provider's name, for the log.
   * @param url - The provider's fixed JWKS URL.
   * @param limits - The bounds of the fetch and the cache.
   */
  constructor(
    private readonly provider: IdTokenProvider,
    private readonly url: string,
    limits: JwksClientLimits = {}
  ) {
    // Not validated: the only caller, `buildOAuthIdTokenVerifiers`, passes no limits, so the default is the only value that reaches `AbortSignal.timeout`.
    this.timeoutMs = limits.timeoutMs ?? 5_000
    this.maxBytes = limits.maxBytes ?? 65_536
    this.maxKeys = limits.maxKeys ?? 32
    this.ttlMs = limits.ttlMs ?? 3_600_000
    this.refetchIntervalMs = limits.refetchIntervalMs ?? 60_000
  }

  /**
   * Finds the entry of a key id, fetching the document when the cache is empty or stale, and refetching it once
   * for an id it does not hold when the last fetch is older than the refetch interval.
   *
   * @param kid - The key id a token's header names.
   * @returns The entry, or `undefined` when the provider does not publish that id.
   * @throws {AuthException} `auth.service_unavailable` when the document cannot be fetched.
   */
  async findKey(kid: string): Promise<JwkEntry | undefined> {
    const now = Date.now()
    const set = this.#set
    const fresh = set !== null && now - set.fetchedAt < this.ttlMs
    if (fresh && set.keys.has(kid)) return checked(set.keys.get(kid))
    let pending = this.#pending
    if (pending === null) {
      if (now - this.#attemptedAt < this.refetchIntervalMs) {
        // A fetch ran within the interval: a fresh set without the id answers no key, and no set means that fetch failed.
        if (fresh) return checked(undefined)
        throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
      }
      pending = this.start(now)
    }
    const loaded = await awaiting(pending)
    try {
      return checked(loaded.value.keys.get(kid))
    } catch (error: unknown) {
      throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE, undefined, { cause: error })
    }
  }

  /** Starts the one fetch every concurrent caller waits for. */
  private start(now: number): Promise<Settled<KeySet>> {
    this.#attemptedAt = now
    const pending = started(this.load())
    this.#pending = pending
    return pending
  }

  /** Fetches the document within the deadline, keeps it on success and logs a failure. */
  private async load(): Promise<KeySet> {
    try {
      const fetched = await awaiting(
        withDeadline(() => this.download(), this.timeoutMs, 'jwks: timed out')
      )
      const set = fetched.value
      this.#set = set
      return checked(set)
    } catch (error: unknown) {
      const via = this.provider
      logEvent(this.logger, 'AUTH_OAUTH_JWKS_UNAVAILABLE', {
        via,
        detail: describeChannelStatus(error)
      })
      throw error
    } finally {
      this.#pending = null
    }
  }

  /** Requests the document from the fixed URL and parses it. */
  private async download(): Promise<KeySet> {
    const response = await pinned(
      fetch(this.url, {
        headers: { accept: 'application/json' },
        // The URL is fixed: a redirect would hand the choice of the keys to whoever answers it.
        redirect: 'error',
        signal: AbortSignal.timeout(this.timeoutMs)
      })
    )
    if (!response.ok) throw new Error(`jwks: status ${response.status}`)
    const text = await this.readBounded(response)
    return checked(parseKeySet(text, this.maxKeys))
  }

  /**
   * Reads the body, refusing it once it is larger than the bound. The declared length is not read: the bytes
   * counted as they arrive are the bound, whatever the answer claims.
   */
  private async readBounded(response: Response): Promise<string> {
    const body = response.body
    if (body === null) throw new Error('jwks: empty response')
    const reader = body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const chunk = await pinned(reader.read())
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size > this.maxBytes) {
        markHandled(reader.cancel())
        throw new Error('jwks: response too large')
      }
      chunks.push(chunk.value)
    }
    return checked(Buffer.concat(chunks).toString('utf8'))
  }
}
