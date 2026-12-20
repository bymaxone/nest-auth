/**
 * @fileoverview The per-IP rate-limit options of the module: where the client address comes from, the
 * discriminated union on `enabled`, and the opt-in that also writes the handler metadata another
 * limiter reads.
 *
 * @layer Interface
 */

/**
 * How the client IP that keys the per-route limit is derived.
 *
 * - `'peer'` — the socket peer address, read directly from the connection. Never consults
 *   `X-Forwarded-For`, so a spoofed header cannot buy an attacker a fresh budget.
 * - `'trusted-proxy'` — Express's `req.ip`, which honours the app's `trust proxy` setting and
 *   therefore the forwarding headers it admits. When that entry is not an address the nearest
 *   trusted hop is used instead, and a non-address string is never the key.
 *
 * `'trusted-proxy'` is only as honest as the hops in front of the app. Behind such a proxy each
 * hop appends the address it saw, so the client is the rightmost entry that is not itself a
 * trusted proxy. A hop that forwards the client's own `X-Forwarded-For` unchanged lets the client
 * choose its address, and a client that varies a valid address gets a fresh budget every time;
 * behind such a hop use `'peer'`, or make the hop append or overwrite the header.
 *
 * Whichever source keys the limit, the address recorded on a session, passed in a hook's context
 * and carried by an API-key audit event is the same validated one: an address, or an empty
 * string when none can be read.
 */
export type ClientIpSource = 'peer' | 'trusted-proxy'

/**
 * Per-IP rate limiting, as a discriminated union on `enabled`.
 *
 * The limiter is on unless it is turned off, and while it is on the deployment must say which
 * address keys it. Neither value can be the default, because each is a working limiter in one
 * deployment and no limiter at all in the other: `'peer'` behind any proxy reads the proxy's
 * address for every client, so all of them share one bucket and a single caller sending a
 * handful of logins can lock out the whole user base with no credential; `'trusted-proxy'` on a
 * directly exposed app reads whatever the caller wrote in `X-Forwarded-For`, and a limiter whose
 * key the attacker picks enforces nothing. Both look like a working limiter at runtime, and
 * nothing detects the mismatch.
 *
 * The union is what makes that a compile error rather than a startup one. `resolveOptions`
 * still checks it — the type binds a TypeScript consumer and nobody else, and this is a
 * published package that is also called from JavaScript and configured from JSON.
 */
export type BymaxAuthRateLimitSwitch =
  | {
      /**
       * Whether the library enforces the per-route limits in `AUTH_THROTTLE_CONFIGS`.
       * Default: `true`.
       *
       * Those numbers used to be advisory — they took effect only if the host wired
       * `ThrottlerModule` and registered its guard, and a deployment that did not ran every auth
       * route unlimited without being told. The library now enforces them itself, backed by the
       * same Redis counter as the brute-force lockout, so the limit also holds across instances.
       */
      readonly enabled?: true
      /** Required while the limiter is on. See {@link ClientIpSource}. */
      readonly clientIpSource: ClientIpSource
    }
  | {
      /**
       * Set `false` when the same limits are already enforced at the edge (an API gateway, a
       * WAF, or a host-side `ThrottlerModule`) and counting twice is not wanted.
       */
      readonly enabled: false
      /** Never read while the limiter is off, so it need not be stated. */
      readonly clientIpSource?: ClientIpSource
    }

/** How this library tells another limiter which routes it already limits. */
export interface BymaxAuthRateLimitMarkerOption {
  /**
   * Also write the handler metadata `bymax-one:rate-limit:external` on every route this library
   * limits. Default: `false`.
   *
   * By default the library answers per application through `BYMAX_RATE_LIMIT_EXTERNAL_LIMITER`, the
   * port of `@bymax-one/nest-core` (1.9.1 or later), which the core limiter reads from the
   * application it runs in. Set this to `true` only when the host's limiter is not that one and
   * skips routes by reading the metadata.
   *
   * The metadata sits on the handler function, which every application of the process built from
   * the same controller classes shares, so it cannot say which application enforces the limit. It
   * therefore fails closed: it reads `true` only while every such application enforces the limit,
   * and one application with `rateLimit.enabled: false` makes it `false` for the rest of the
   * process, so the enforcing application's routes are then counted twice. Applications that share a
   * controller class must set this the same: a mix is refused at startup, in either start order,
   * because the shared value would make a limiter skip the application that left it unset. A process
   * with one application is not affected.
   */
  readonly writeExternalMarker?: boolean
}

/** Per-IP rate limiting: {@link BymaxAuthRateLimitSwitch} plus {@link BymaxAuthRateLimitMarkerOption}. */
export type BymaxAuthRateLimitOptions = BymaxAuthRateLimitSwitch & BymaxAuthRateLimitMarkerOption
