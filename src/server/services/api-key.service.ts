/**
 * @fileoverview Issues, revokes and rotates service API keys.
 *
 * @layer Service
 */

import { Inject, Injectable } from '@nestjs/common'

import {
  BYMAX_AUTH_API_KEY_CLOCK,
  GUARDED_API_KEY_REPOSITORY,
  BYMAX_AUTH_OPTIONS
} from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { apiKeyDigest, formatApiKey, generateApiKeySecret } from '../crypto/api-key'
import { randomUUID } from '../crypto/captured-crypto'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type {
  ApiKeyListState,
  ApiKeyPage,
  ApiKeyState,
  AuthApiKey,
  AuthApiKeySummary,
  IApiKeyRepository
} from '../interfaces/api-key-repository.interface'
import { exceedsCodePoints } from '../utils/code-points'
import { checked, pinned, PinnedAll } from '../utils/settle'
import type { ApiKeyClock } from './api-key-clock'

/** Longest label accepted, in characters. A label names a machine caller, it is not a payload. */
export const API_KEY_MAX_LABEL_LENGTH = 128

/** Longest rotation overlap accepted, in seconds: 30 days. */
export const API_KEY_MAX_OVERLAP_SECONDS = 2_592_000

/**
 * Characters that would corrupt or spoof a log line or an audit row carrying the label: control
 * characters (C0 and C1), format characters (zero-width, directional overrides and isolates, the
 * byte order mark, the soft hyphen) and the Unicode line and paragraph separators.
 */
const CONTROL_CHARACTERS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

/** Page size when a list names none. */
const DEFAULT_LIST_LIMIT = 25

/** The largest page a list may ask for. */
const MAX_LIST_LIMIT = 100

/** Longest cursor accepted: the host's own encoding, and not a payload. */
const MAX_CURSOR_LENGTH = 1024

const LIST_STATES: ReadonlySet<unknown> = new Set(['active', 'expired', 'revoked', 'all'])

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** What issuing a key asks for. */
export interface IssueApiKeyInput {
  /** Machine caller's name. Not unique. 1 to {@link API_KEY_MAX_LABEL_LENGTH} characters. */
  label: string
  /** Scopes to grant: non-empty, each from `apiKeys.scopes`. */
  scopes: readonly string[]
  /** When the key stops verifying. Must be in the future. Absent means it does not expire. */
  expiresAt?: Date
}

/** A newly issued key. */
export interface IssuedApiKey {
  /**
   * The plaintext key. Returned this once and never retrievable again: only its digest is
   * stored. Hand it to the machine caller and do not log it.
   */
  key: string
  /** The stored row without its digest. */
  record: AuthApiKeySummary
}

/** What rotating a key asks for. */
export interface RotateApiKeyInput {
  /**
   * Seconds the old key keeps verifying after the new one is issued. `0` retires it at once.
   * An integer from 0 to {@link API_KEY_MAX_OVERLAP_SECONDS}.
   */
  overlapSeconds: number
  /** Expiry for the NEW key. Absent means it does not expire; the old key's expiry is not inherited. */
  expiresAt?: Date
}

/** What listing keys asks for. Every field is optional. */
export interface ListApiKeysParams {
  /** Which keys to return, judged at the service clock. Default `active`. */
  state?: ApiKeyListState
  /** Only keys with exactly this label: 1 to {@link API_KEY_MAX_LABEL_LENGTH} characters. */
  label?: string
  /** Only keys holding this scope. */
  scope?: string
  /** The `nextCursor` of the previous page, passed back untouched. */
  cursor?: string
  /** Page size, an integer from 1 to 100. Default 25; more than 100 is refused, not clamped. */
  limit?: number
}

/**
 * Issues, revokes, rotates and reads service keys.
 *
 * Rotation is not special-cased: it issues a second key with the same label and scopes, and
 * retires the first after the overlap. Several active keys sharing a label is the ordinary state.
 */
@PinnedAll()
@Injectable()
export class ApiKeyService {
  constructor(
    @Inject(GUARDED_API_KEY_REPOSITORY) private readonly repository: IApiKeyRepository,
    @Inject(BYMAX_AUTH_API_KEY_CLOCK) private readonly clock: ApiKeyClock,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions
  ) {}

  /**
   * Issues a new key.
   *
   * @param input - Label, scopes and optional expiry.
   * @returns The plaintext key (once) and the stored record.
   * @throws {AuthException} `auth.validation` for a bad label, scope list or expiry.
   */
  async issue(input: IssueApiKeyInput): Promise<IssuedApiKey> {
    return checked(await pinned(this.create(input)))
  }

  /**
   * Stores a new key, recording the key it replaces when `rotatedFromId` is given. Private so the
   * provenance of a key can only come from `rotate`, never from a caller of `issue`.
   */
  private async create(input: IssueApiKeyInput, rotatedFromId?: string): Promise<IssuedApiKey> {
    const now = this.clock.now()
    const label = this.validatedLabel(input.label)
    const scopes = this.validatedScopes(input.scopes)
    const expiresAt = this.validatedExpiry('expiresAt', input.expiresAt, now)

    const id = randomUUID()
    const secret = generateApiKeySecret()
    const stored = await pinned(
      this.repository.create({
        id,
        label,
        digest: apiKeyDigest(secret, this.options.apiKeys.pepper),
        scopes,
        createdAt: now,
        expiresAt,
        ...(rotatedFromId === undefined ? {} : { rotatedFromId })
      })
    )
    return checked({
      key: formatApiKey(this.options.apiKeys.prefix, id, secret),
      record: summary(stored, now)
    })
  }

  /**
   * Revokes a key now. Revoking an already revoked key succeeds.
   *
   * @param id - The key's row id.
   * @throws {AuthException} `auth.api_key_not_found` when no such key exists.
   */
  async revoke(id: string): Promise<void> {
    if (
      !UUID_PATTERN.test(id) ||
      !(await pinned(this.repository.markRevoked(id, this.clock.now())))
    ) {
      throw new AuthException(AUTH_ERROR_CODES.API_KEY_NOT_FOUND)
    }
  }

  /**
   * Replaces a key with a new one carrying the same label and scopes.
   *
   * The new key is issued first and the old one retired second, so a failure between the two
   * leaves both valid — the safe direction — rather than neither.
   *
   * With an overlap the old key's deadline is lowered through the repository's optional
   * `limitExpiry`, an atomic minimum, so concurrent rotations of one key cannot push a shorter
   * deadline back. A repository without it gets a read followed by `setExpiry`, which two
   * rotations of the same key can interleave; such a host must serialize rotation per key.
   *
   * @param id - The active key to replace.
   * @param input - The overlap and an optional expiry for the new key.
   * @returns The new key, plaintext once.
   * @throws {AuthException} `auth.validation` for a bad overlap or expiry;
   *   `auth.api_key_not_found` when no ACTIVE key has this id (a revoked or expired key is not
   *   rotated: that would re-issue access nobody holds).
   */
  async rotate(id: string, input: RotateApiKeyInput): Promise<IssuedApiKey> {
    const now = this.clock.now()
    const overlap = input.overlapSeconds
    if (!Number.isInteger(overlap) || overlap < 0 || overlap > API_KEY_MAX_OVERLAP_SECONDS) {
      throw validation(
        'overlapSeconds',
        `overlapSeconds must be an integer from 0 to ${API_KEY_MAX_OVERLAP_SECONDS}`
      )
    }
    const newExpiry = this.validatedExpiry('expiresAt', input.expiresAt, now)

    const old = UUID_PATTERN.test(id) ? await pinned(this.repository.findById(id)) : null
    if (old === null || !isActive(old, now)) {
      throw new AuthException(AUTH_ERROR_CODES.API_KEY_NOT_FOUND)
    }

    const issued = await pinned(
      this.create(
        {
          label: old.label,
          scopes: old.scopes,
          ...(newExpiry === null ? {} : { expiresAt: newExpiry })
        },
        old.id
      )
    )

    if (overlap === 0) {
      await pinned(this.repository.markRevoked(old.id, now))
    } else {
      const retireAt = new Date(now.getTime() + overlap * 1000)
      if (this.repository.limitExpiry !== undefined) {
        // The repository takes the minimum itself, so nothing read earlier can overwrite a
        // shorter deadline another rotation of this key set in between.
        await pinned(this.repository.limitExpiry(old.id, retireAt))
      } else {
        const sooner =
          // At equal instants the overlap deadline is what the repository is handed, not the stored Date.
          old.expiresAt !== null && old.expiresAt.getTime() < retireAt.getTime()
            ? old.expiresAt
            : retireAt
        await pinned(this.repository.setExpiry(old.id, sooner))
      }
    }
    return checked(issued)
  }

  /**
   * Lists keys, newest first, each with the state it is in now.
   *
   * @param params - The state, filters and page.
   * @returns One page of keys without their digests.
   * @throws {AuthException} `auth.validation` for a bad filter or page;
   *   `auth.feature_not_configured` (501) when the repository has no `list`.
   */
  async list(params: ListApiKeysParams = {}): Promise<ApiKeyPage<AuthApiKeySummary>> {
    const { list } = this.repository
    if (list === undefined) throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    const now = this.clock.now()
    const state = this.validatedListState(params.state)
    const limit = this.validatedListLimit(params.limit)
    const label = params.label === undefined ? undefined : this.validatedLabel(params.label)
    const scope = this.validatedFilter('scope', params.scope, API_KEY_MAX_LABEL_LENGTH)
    const cursor = this.validatedFilter('cursor', params.cursor, MAX_CURSOR_LENGTH)
    const page = await pinned(
      list.call(this.repository, {
        state,
        now,
        limit,
        ...(label === undefined ? {} : { label }),
        ...(scope === undefined ? {} : { scope }),
        ...(cursor === undefined ? {} : { cursor })
      })
    )
    return checked({
      items: page.items.map((row) => summary(row, now)),
      nextCursor: page.nextCursor
    })
  }

  /**
   * Reads one key.
   *
   * @param id - The key's row id.
   * @returns The key without its digest, with its state.
   * @throws {AuthException} `auth.api_key_not_found` when no such key exists.
   */
  async get(id: string): Promise<AuthApiKeySummary> {
    const row = UUID_PATTERN.test(id) ? await pinned(this.repository.findById(id)) : null
    if (row === null) throw new AuthException(AUTH_ERROR_CODES.API_KEY_NOT_FOUND)
    return checked(summary(row, this.clock.now()))
  }

  private validatedListState(state: unknown): ApiKeyListState {
    if (state === undefined) return 'active'
    if (!LIST_STATES.has(state)) {
      throw validation('state', 'state must be active, expired, revoked or all')
    }
    return state as ApiKeyListState
  }

  private validatedListLimit(limit: unknown): number {
    if (limit === undefined) return DEFAULT_LIST_LIMIT
    if (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > MAX_LIST_LIMIT) {
      throw validation('limit', `limit must be an integer from 1 to ${MAX_LIST_LIMIT}`)
    }
    return limit as number
  }

  private validatedFilter(field: string, value: unknown, max: number): string | undefined {
    if (value === undefined) return undefined
    if (typeof value !== 'string' || value.length === 0 || value.length > max) {
      throw validation(field, `${field} must be 1 to ${max} characters`)
    }
    return value
  }

  private validatedLabel(label: unknown): string {
    if (
      typeof label !== 'string' ||
      label.trim().length === 0 ||
      exceedsCodePoints(label, API_KEY_MAX_LABEL_LENGTH) ||
      CONTROL_CHARACTERS.test(label)
    ) {
      throw validation(
        'label',
        `label must be 1 to ${API_KEY_MAX_LABEL_LENGTH} characters with no control characters`
      )
    }
    return label
  }

  private validatedScopes(scopes: unknown): readonly string[] {
    if (!Array.isArray(scopes) || scopes.length === 0) {
      throw validation('scopes', 'scopes must be a non-empty list')
    }
    const vocabulary = new Set(this.options.apiKeys.scopes)
    const seen = new Set<unknown>()
    for (const scope of scopes) {
      // The vocabulary holds only strings, so `has` also refuses a non-string entry.
      if (!vocabulary.has(scope as string)) {
        throw validation('scopes', 'every scope must come from the configured vocabulary')
      }
      if (seen.has(scope)) throw validation('scopes', 'scopes must not repeat')
      seen.add(scope)
    }
    return [...(scopes as string[])]
  }

  private validatedExpiry(field: string, value: Date | undefined, now: Date): Date | null {
    if (value === undefined) return null
    if (
      !(value instanceof Date) ||
      Number.isNaN(value.getTime()) ||
      value.getTime() <= now.getTime()
    ) {
      throw validation(field, `${field} must be a valid date in the future`)
    }
    return value
  }
}

function isActive(key: AuthApiKey, now: Date): boolean {
  const nowMs = now.getTime()
  return key.revokedAt === null && (key.expiresAt === null || key.expiresAt.getTime() > nowMs)
}

function stateOf(key: AuthApiKey, now: Date): ApiKeyState {
  if (key.revokedAt !== null) return 'revoked'
  return key.expiresAt !== null && key.expiresAt.getTime() <= now.getTime() ? 'expired' : 'active'
}

function summary(row: AuthApiKey, now: Date): AuthApiKeySummary {
  const { digest: _digest, ...rest } = row
  return { ...rest, state: stateOf(row, now) }
}

function validation(field: string, message: string): AuthException {
  return new AuthException(AUTH_ERROR_CODES.VALIDATION, [{ field, message }])
}
