/**
 * The records the service-key hooks receive.
 *
 * Re-exported by `auth-hooks.interface.ts`, which keeps the import path of every one of them.
 *
 * @layer Interface
 */

/** Why a service-key request was refused. Absent on an admitted request. */
export type ApiKeyDenyReason =
  | 'missing'
  | 'malformed'
  | 'unknown'
  | 'wrong_secret'
  | 'revoked'
  | 'expired'
  | 'scope_insufficient'
  | 'route_undeclared'
  | 'store_error'
  | 'tenant_mismatch'
  | 'tenant_unusable'

/** One write to a service key, with its owner (`null` for an installation-level key). See `onApiKeyLifecycle`. */
export interface ApiKeyLifecycleEvent {
  /** What was written. */
  type: 'issued' | 'rotated' | 'revoked'
  /** The row id of the key the event is about. */
  keyId: string
  /** The key's label. */
  label: string
  /** The key's scopes. */
  scopes: readonly string[]
  /** The opaque identifier the host passed as `actor`, or `null` when it passed none. */
  actor: string | null
  /** The key this one replaced, for `rotated`; `null` otherwise. */
  rotatedFromId: string | null
  /** The key's expiry as an ISO-8601 UTC instant, or `null` when it does not expire. */
  expiresAt: string | null
  tenantId: string | null
  workspaceId: string | null
}

/** One audited service-key request. See `onApiKeyRequest`. */
export interface ApiKeyAccessEvent {
  /** Whether the request was admitted. */
  outcome: 'allowed' | 'denied'
  /** Why it was refused; `null` when admitted. */
  reason: ApiKeyDenyReason | null
  /** The row id of the key when the presented key named an existing row (the half that is not secret), else `null`. */
  keyId: string | null
  /** The label of the identified key, or `null` when none was. */
  label: string | null
  tenantId: string | null
  /** HTTP method. */
  method: string
  /** The route PATTERN (`/videos/:id`), never the concrete URL, so path identifiers stay out of the audit log; empty when none matched. */
  route: string
  /** The scopes the route requires ALL of. Empty when the route declares none. */
  requiredScopes: readonly string[]
  /** The scopes the route accepts ANY of. Empty when the route declares no any-of set. */
  anyOfScopes: readonly string[]
  /** Client address as the host's trusted-proxy configuration resolves it. */
  ip: string
}
