/**
 * Which kind of session a token store holds: a tenant user's or a platform administrator's.
 *
 * A store holds one pair, and the pair belongs to one plane. Two clients of different planes over
 * the same store would write each other's tokens, rotate each other's refresh token and sign each
 * other out, so the first client built over a store claims it for its plane and a client of the
 * other plane is refused. Client layer: it imports the store port and nothing else.
 */

import type { AuthTokenStore } from './tokenStore'

/** The two kinds of session a bearer client can hold. */
export type StorePlane = 'tenant' | 'platform'

/**
 * A bearer client was built over a token store that already belongs to the other plane.
 *
 * Give each plane its own store: back each with its own keychain entry. The message names the two
 * planes and carries no token.
 */
export class AuthTokenStorePlaneError extends Error {
  /** Stable machine-readable code, for a host that branches on the error. */
  readonly code = 'token_store_plane_mismatch' as const
  /** The plane of the client that was refused. */
  readonly plane: StorePlane
  /** The plane the store already belongs to. */
  readonly claimedBy: StorePlane

  constructor(plane: StorePlane, claimedBy: StorePlane) {
    super(
      `This token store already holds ${claimedBy} sessions, so a ${plane} client cannot use it; give each plane its own store`
    )
    this.name = 'AuthTokenStorePlaneError'
    this.plane = plane
    this.claimedBy = claimedBy
  }
}

/** The plane each store was first built into a client for. */
const planes = new WeakMap<AuthTokenStore, StorePlane>()

/**
 * Claims `store` for `plane`, or confirms an earlier claim of the same plane. Not part of the public
 * API: the bearer transport calls it once per client.
 *
 * @param store - The store a client is built over.
 * @param plane - The plane of that client.
 * @throws {AuthTokenStorePlaneError} When the store already belongs to the other plane.
 */
export function claimStore(store: AuthTokenStore, plane: StorePlane): void {
  const claimed = planes.get(store)
  if (claimed !== undefined && claimed !== plane) throw new AuthTokenStorePlaneError(plane, claimed)
  planes.set(store, plane)
}
