/**
 * @fileoverview The drop of an account's pending one-time codes, as the main entry binds it.
 *
 * @layer Admin
 */

/** Drops the pending record stored under `identifier` for `purpose`; an absent record is not an error. */
export type PendingCodeDrop = (purpose: string, identifier: string) => Promise<void>

/**
 * Injection token of {@link PendingCodeDrop}. It is the registered symbol the main entry binds, because
 * this subpath reaches the main entry only through its package name.
 */
export const BYMAX_AUTH_PENDING_CODE_DROP = Symbol.for('@bymax-one/nest-auth:pending-code-drop')
