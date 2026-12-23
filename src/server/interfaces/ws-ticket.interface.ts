/**
 * @fileoverview The verified-identity snapshot bound to a WebSocket upgrade ticket.
 *
 * @layer Interface
 */

/**
 * Lifetime of a WebSocket upgrade ticket, in seconds.
 *
 * Short on purpose: the ticket only has to survive the round trip between the mint call and
 * the browser opening the socket. Anything longer widens the window in which a ticket captured
 * from a URL — the one place it is unavoidably visible — is still worth replaying.
 *
 * rust-auth pins the identical value (`WS_TICKET_TTL_SECONDS`), so a ticket minted by one
 * backend and redeemed by the other over a shared Redis has the same lifetime either way.
 */
export const WS_TICKET_TTL_SECONDS = 30

/**
 * The identity plane a ticket was minted for. `wst:` is one keyspace shared by both planes (and by
 * rust-auth), so the plane travels in the record rather than being read off a missing field.
 */
export type WsTicketPlane = 'dashboard' | 'platform'

/**
 * The identity a redeemed ticket authorizes a socket as.
 *
 * A snapshot, never a token: it is what the access JWT already proved at mint time, frozen for
 * the socket's lifetime. It carries no signature and nothing that can be
 * presented back to the REST surface — a leaked snapshot buys an attacker a socket, not a
 * session. It does carry the minting token's `jti` and `epoch`, the two keys the revocation
 * channels are read by, so that redeeming it can be refused exactly when that token would be.
 *
 * The field names are the wire contract shared with rust-auth
 * (`conformance/wire-contract.json`, `recordEncodings.wsTicket`): both backends read each
 * other's tickets over one Redis.
 */
export interface WsTicketSnapshot {
  /** The subject — the internal user id. */
  sub: string
  /**
   * The plane the ticket was minted for. This library always writes it. Optional on read because a
   * record written by another backend carries none: such a record is a dashboard ticket when it names a
   * tenant and is refused when it names none, and a record whose plane contradicts its tenant is refused
   * (see {@link wsTicketPlane}).
   */
  plane?: WsTicketPlane
  /**
   * The tenant scope. A dashboard snapshot always carries it; a platform one never does, and the
   * WebSocket guard refuses a snapshot that lacks it.
   */
  tenantId?: string
  /** The user's role at mint time. */
  role: string
  /** The account status at mint time. */
  status: string
  /** Whether MFA is enabled on the account. */
  mfaEnabled: boolean
  /** Whether the originating session had already satisfied MFA. */
  mfaVerified: boolean
  /**
   * The `jti` of the access token that minted the ticket — the key of the per-token blacklist.
   * An identifier, not a credential: it cannot be presented to the REST surface.
   */
  jti: string
  /**
   * The user's token epoch stamped on the minting access token, `0` when it carried none. A ticket
   * whose epoch is below the user's current one belongs to a session a bulk revocation ended.
   */
  epoch: number
  /**
   * The expiry of the access token that minted the ticket, in seconds since the Unix epoch.
   * Optional: a record written without it is accepted. A logout is remembered only until the token
   * expires, so past this instant {@link AuthRevocationService.isAccessTokenRevoked} no longer
   * reports it: a transport that stays open should end by then.
   */
  exp?: number
  /**
   * The `sid` of the access token that minted the ticket, so that redeeming it is refused once its
   * session has been ended. Absent when the token carried none; such a record is accepted.
   */
  sid?: string
}
