/**
 * @fileoverview What a tenant resolver may read from a request.
 * @layer Interface
 */

/**
 * What a `BymaxAuthModuleOptions.tenantIdResolver` may rely on, on every transport.
 *
 * Over HTTP the resolver is handed the Express request; on a WebSocket upgrade there is none, so
 * it is handed an object carrying only these fields. Typing the parameter as this, rather than as
 * the full request, makes the compiler refuse a resolver that reads `cookies`, `ip` or `ips` —
 * the fields an upgrade lacks — instead of leaving that to a runtime refusal of every socket.
 *
 * `hostname` is the `Host` header with the port cut (a bracketed IPv6 literal keeps its brackets),
 * `''` when an upgrade carries none or repeats it. It reads `X-Forwarded-Host` instead only when
 * `BymaxAuthModuleOptions.isTrustedProxy` approves the TCP peer. `url` is `''` when the
 * transport exposes none.
 */
export interface TenantResolverRequest {
  readonly headers: Readonly<Record<string, string | string[] | undefined>>
  readonly url: string
  readonly hostname: string
}
