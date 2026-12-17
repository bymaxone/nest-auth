/**
 * @fileoverview Persistence contract and value types for scoped service API keys.
 *
 * The host implements {@link IApiKeyRepository} against its own store, as it does for users.
 * Nothing here is reversible: a row carries the HMAC digest of the secret and never the secret.
 *
 * @layer Interface
 */

/** One stored service key. */
export interface AuthApiKey {
  /** Row id, a lowercase UUID. It is the public half of the key a caller presents. */
  id: string
  /**
   * Human name for the machine caller this key belongs to. NOT unique: several active keys may
   * share one label, which is what makes an overlapping rotation possible.
   */
  label: string
  /** Lowercase hex HMAC-SHA-256 of the secret under the pepper. 64 characters. */
  digest: string
  /** Scopes this key holds. A route is admitted only when the key holds every scope it declares. */
  scopes: readonly string[]
  /** When the key was issued. */
  createdAt: Date
  /** The key stops verifying at this instant, when set. */
  expiresAt: Date | null
  /** When set, the key no longer verifies, on every instance, whatever instant it holds. */
  revokedAt: Date | null
  /** Last time the key verified. Advisory and coalesced: see `apiKeys.lastUsedFlushSeconds`. */
  lastUsedAt: Date | null
  /** Who issued the key, as the caller named them. Absent on a key issued without an actor. */
  createdBy?: string | null
  /** Who revoked the key, as the caller named them. Absent until a revocation names one. */
  revokedBy?: string | null
  /** The id of the key this one replaced in a rotation. Absent on a key issued directly. */
  rotatedFromId?: string | null
  /**
   * The tenant that owns the key. `null`, `undefined` and an absent column all mean the key is
   * installation-level: a row stored before ownership existed has no owner and stays that way.
   */
  tenantId?: string | null
  /**
   * The workspace inside {@link tenantId} the key was issued for. Informational: the library
   * carries and reports it, and never confines a caller by it. Meaningful only with a `tenantId`.
   */
  workspaceId?: string | null
}

/**
 * Who a key belongs to: `tenant` when it has a `tenantId`, `installation` when it has none. A
 * row without the field is `installation`, so existing keys keep every power they had.
 */
export type ApiKeyLevel = 'installation' | 'tenant'

/**
 * Where a key stands at an instant: `revoked` once a revocation is stored, whatever its expiry;
 * `expired` once its expiry has passed; `active` otherwise. A key inside a rotation overlap has
 * not reached its expiry and is `active`.
 */
export type ApiKeyState = 'active' | 'expired' | 'revoked'

/**
 * A stored key without its digest, with the {@link ApiKeyState} it is in at the service clock:
 * what an operator-facing call may return or log.
 */
export type AuthApiKeySummary = Omit<AuthApiKey, 'digest'> & {
  /** Derived at read time from `revokedAt` and `expiresAt`; never stored. */
  state: ApiKeyState
}

/** The keys a list may ask for: one {@link ApiKeyState}, or `all` of them. */
export type ApiKeyListState = ApiKeyState | 'all'

/** What {@link IApiKeyRepository.list} is asked for. Every field is already validated. */
export interface ApiKeyListQuery {
  /** Which keys to return. */
  state: ApiKeyListState
  /** The instant `state` is judged at: the service clock, so every instance agrees. */
  now: Date
  /** Only keys carrying exactly this label. */
  label?: string
  /** Only keys holding this scope. */
  scope?: string
  /** Only keys of this {@link ApiKeyLevel}. */
  level?: ApiKeyLevel
  /** Only keys owned by exactly this tenant. */
  tenantId?: string
  /** Only keys issued for exactly this workspace. */
  workspaceId?: string
  /** The `nextCursor` of the previous page, or absent for the first. */
  cursor?: string
  /** Page size, 1 to 100. */
  limit: number
}

/** One page of keys and where the next one starts. */
export interface ApiKeyPage<T> {
  /** The keys of this page. */
  items: T[]
  /** Pass it back as the cursor for the next page; `null` on the last one. */
  nextCursor: string | null
}

/** What the verified request carries as `request.apiKey`. */
export interface ApiKeyPrincipal {
  /** The key's row id: the stable handle to bucket a rate limit on after verification. */
  readonly id: string
  /** The machine caller's label. */
  readonly label: string
  /** The scopes the key holds. */
  readonly scopes: readonly string[]
  /** The tenant that owns the key; `null` for an installation-level key. */
  readonly tenantId: string | null
  /** The workspace the key was issued for, informational; `null` when none. Never confines a caller. */
  readonly workspaceId: string | null
  /** `tenant` when {@link tenantId} is set, `installation` when it is `null`. */
  readonly level: ApiKeyLevel
}

/**
 * Persistence port for service API keys.
 *
 * @remarks
 * The library supplies `id` and `digest`; the store only persists them. Verification reads one
 * row per request, so `findById` should be a primary-key lookup.
 */
export interface IApiKeyRepository {
  /**
   * Finds a key by its row id.
   *
   * @param id - The id embedded in the presented key.
   * @returns The row, or `null` when none exists. Revoked and expired rows are still returned:
   *   the library decides validity, so every refusal takes the same steps.
   */
  findById(id: string): Promise<AuthApiKey | null>

  /**
   * Inserts a new key.
   *
   * @param row - The row to store. `id` is generated by the library.
   * @returns The stored row.
   */
  create(row: {
    id: string
    label: string
    digest: string
    scopes: readonly string[]
    createdAt: Date
    expiresAt: Date | null
    /** The key this one replaces, set by a rotation. */
    rotatedFromId?: string
    /** Who issued it, as the host gave it. Present only when the host gave one. */
    createdBy?: string
    /** The owning tenant. Absent for an installation-level key. */
    tenantId?: string
    /** The workspace the key was issued for. Present only with `tenantId`. */
    workspaceId?: string
  }): Promise<AuthApiKey>

  /**
   * Marks a key revoked.
   *
   * @param id - The key to revoke.
   * @param at - The instant it stops verifying.
   * @param by - Who revokes it, as the host gave it; absent when it gave none. An adapter that
   *   ignores it keeps compiling and loses `revokedBy`.
   * @returns `false` when no such key exists. Revoking an already revoked key is not an error.
   */
  markRevoked(id: string, at: Date, by?: string): Promise<boolean>

  /**
   * Sets when a key stops verifying. Used by rotation to retire the old key after an overlap.
   *
   * @param id - The key to change.
   * @param at - The new expiry instant.
   * @returns `false` when no such key exists.
   */
  setExpiry(id: string, at: Date): Promise<boolean>

  /**
   * Lowers when a key stops verifying to `at`, never raising it: an atomic minimum.
   *
   * OPTIONAL, and the right way for rotation to retire a key. Rotation reads the key, decides a
   * deadline and writes it, and two rotations of one key interleave: with only {@link setExpiry}
   * a delayed rotation with a longer overlap overwrites the shorter deadline another one set, and
   * the old key keeps verifying past the shortest overlap anyone asked for. Implement this as one
   * statement so the comparison and the write cannot be separated:
   * `UPDATE ... SET expires_at = LEAST(COALESCE(expires_at, :at), :at) WHERE id = :id`, or an
   * update guarded by `WHERE expires_at IS NULL OR expires_at > :at`.
   *
   * When the repository implements it, rotation calls it with the end of the overlap and does not
   * compute a minimum itself. Without it, rotation falls back to reading the current expiry and
   * calling {@link setExpiry}, which is not safe against concurrent rotations of the same key: a
   * host that cannot implement this method must serialize rotation per key.
   *
   * @param id - The key to change.
   * @param at - The latest instant the key may keep verifying until.
   * @returns `false` when no such key exists. A key that already expires at or before `at` is left
   *   unchanged and is not an error.
   */
  limitExpiry?(id: string, at: Date): Promise<boolean>

  /**
   * Records when keys were last used, in one batch.
   *
   * MUST be monotonic: never move `lastUsedAt` backwards (`GREATEST(last_used_at, :at)`, or a
   * `WHERE last_used_at < :at` guard). Several instances flush independently, and a late flush
   * from one must not overwrite a newer value written by another.
   *
   * @param entries - One entry per key, the most recent use seen by this process.
   */
  touchLastUsed(entries: ReadonlyArray<{ id: string; at: Date }>): Promise<void>

  /**
   * Lists every key that carries a label, active or not.
   *
   * @param label - The machine caller's label.
   */
  listByLabel(label: string): Promise<AuthApiKey[]>

  /**
   * Lists keys in one page, newest first.
   *
   * OPTIONAL. Without it `list` answers `auth.feature_not_configured` (501); no other read
   * stands in for it.
   *
   * Order by `(createdAt DESC, id DESC)`: a total order, so a key issued between two requests
   * cannot make a page repeat or skip a row. Judge `query.state` against `query.now`, never the
   * database clock: `revoked` is every row with `revokedAt` set, `expired` a row without it whose
   * `expiresAt` is at or before `now`, `active` the rest. Return `limit` rows at most, with the
   * cursor of the next page when more exist.
   *
   * The cursor is the host's own encoding. One that is malformed, or was issued for other filters,
   * starts again from the first page; it is never an error.
   *
   * `level`, `tenantId` and `workspaceId` filter on the owner columns: `installation` is every row
   * without a `tenantId`. The service re-applies every filter to what it receives and keeps at
   * most `limit` rows, so a row that does not match is dropped, and the cursor stays the host's.
   *
   * @param query - The filters, the instant to judge state at, and the page.
   * @returns One page of full rows, at most `query.limit` of them; the service strips the digest.
   */
  list?(query: ApiKeyListQuery): Promise<ApiKeyPage<AuthApiKey>>
}
