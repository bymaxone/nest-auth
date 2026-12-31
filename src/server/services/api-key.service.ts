/**
 * @fileoverview Issues, revokes and rotates service API keys.
 *
 * @layer Service
 */

import { Inject, Injectable, Logger } from '@nestjs/common'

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
  ApiKeyLevel,
  ApiKeyListQuery,
  ApiKeyListState,
  ApiKeyPage,
  ApiKeyState,
  AuthApiKey,
  AuthApiKeySummary,
  IApiKeyRepository
} from '../interfaces/api-key-repository.interface'
import type { ApiKeyLifecycleEvent, IAuthHooks } from '../interfaces/auth-hooks.interface'
import { logEvent } from '../observability/log-event'
import { levelOf, ownerOf, tenantOf, workspaceOf } from '../utils/api-key-owner'
import type { KeyOwner } from '../utils/api-key-owner'
import { AuthHooksRef } from '../utils/auth-hooks-ref'
import { applyFunction, freezeObject } from '../utils/captured-builtins'
import { exceedsCodePoints } from '../utils/code-points'
import { runDetached } from '../utils/run-detached'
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

const LIST_LEVELS: ReadonlySet<unknown> = new Set(['installation', 'tenant'])

/** Longest tenant or workspace id accepted, in characters. */
const MAX_OWNER_ID_LENGTH = 128

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** What issuing a key asks for. */
export interface IssueApiKeyInput {
  /** Machine caller's name. Not unique. 1 to {@link API_KEY_MAX_LABEL_LENGTH} characters. */
  label: string
  /** Scopes to grant: non-empty, each from `apiKeys.scopes`. */
  scopes: readonly string[]
  /** When the key stops verifying. Must be in the future. Absent means it does not expire. */
  expiresAt?: Date
  /**
   * Who issues it: an opaque identifier chosen by the host, typically `<plane>:<userId>`. Stored
   * as given, never interpreted, and returned in the summary. 1 to {@link API_KEY_MAX_LABEL_LENGTH}
   * characters with no control characters. Absent records no issuer.
   */
  actor?: string
  /**
   * The tenant that will own the key: 1 to 128 characters, no control characters. Absent issues an
   * installation-level key. A tenant-owned key needs an `actor`, holds no installation scope and
   * counts against `apiKeys.maxActivePerTenant`. Fixed for the key's life and carried through
   * rotation.
   */
  tenantId?: string
  /**
   * The workspace inside {@link tenantId} the key is issued for, as informational as the tenant's
   * own workspace id: stored and reported, never used to confine anyone. Needs a `tenantId`.
   */
  workspaceId?: string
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
  /** Who rotates it, as for {@link IssueApiKeyInput.actor}. Recorded on the new key as its issuer. */
  actor?: string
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
  /** Only keys of this level; `installation` is every key without a tenant. */
  level?: ApiKeyLevel
  /** Only keys owned by exactly this tenant. 1 to 128 characters. */
  tenantId?: string
  /** Only keys issued for exactly this workspace. 1 to 128 characters. */
  workspaceId?: string
}

/** What a tenant-confined list may filter by: the tenant is fixed, so `level` and `tenantId` are not offered. */
export type TenantListApiKeysParams = Omit<ListApiKeysParams, 'level' | 'tenantId'>

/**
 * What a tenant-confined issue asks for: the tenant is fixed and the owner is not the caller's to
 * choose, so there is no `tenantId`, and the `actor` is required.
 */
export type TenantIssueApiKeyInput = Omit<IssueApiKeyInput, 'tenantId' | 'actor'> & {
  /** Who issues it, as for {@link IssueApiKeyInput.actor} but never absent. */
  actor: string
}

/** What a tenant-confined rotation asks for: as {@link RotateApiKeyInput} with the `actor` required. */
export type TenantRotateApiKeyInput = Omit<RotateApiKeyInput, 'actor'> & {
  /** Who rotates it, as for {@link RotateApiKeyInput.actor} but never absent. */
  actor: string
}

/**
 * The key management one tenant may do, confined to that tenant: every key it reads, lists,
 * revokes or rotates is owned by it, and any other key, an installation-level one included,
 * answers exactly as a key that does not exist.
 *
 * Nothing here accepts an owner for an existing key: a key belongs to the tenant it was issued for.
 */
export interface TenantApiKeys {
  /** Lists this tenant's keys, as {@link ApiKeyService.list} does for every key. */
  list(params?: TenantListApiKeysParams): Promise<ApiKeyPage<AuthApiKeySummary>>
  /** Reads one of this tenant's keys; `auth.api_key_not_found` for any other. */
  get(id: string): Promise<AuthApiKeySummary>
  /**
   * Issues a key owned by this tenant, as {@link ApiKeyService.issue} does with `tenantId` set to it.
   * Refused with `auth.api_key_limit_reached` at `apiKeys.maxActivePerTenant`.
   */
  issue(input: TenantIssueApiKeyInput): Promise<IssuedApiKey>
  /** Revokes one of this tenant's keys; `auth.api_key_not_found` for any other. */
  revoke(id: string, actor: string): Promise<void>
  /** Rotates one of this tenant's keys; `auth.api_key_not_found` for any other. */
  rotate(id: string, input: TenantRotateApiKeyInput): Promise<IssuedApiKey>
}

/** A key's validated label, scopes and expiry, read at one instant. */
interface KeyDraft {
  label: string
  scopes: readonly string[]
  expiresAt: Date | null
  now: Date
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
  private readonly logger = new Logger(ApiKeyService.name)

  constructor(
    @Inject(GUARDED_API_KEY_REPOSITORY) private readonly repository: IApiKeyRepository,
    @Inject(BYMAX_AUTH_API_KEY_CLOCK) private readonly clock: ApiKeyClock,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions,
    @Inject(AuthHooksRef) private readonly hooksRef: AuthHooksRef
  ) {}

  /** The host's hooks, read from the module's binding when a hook is needed. */
  private get hooks(): IAuthHooks | null {
    return this.hooksRef.get()
  }

  /**
   * Issues a new key.
   *
   * With a `tenantId` the key belongs to that tenant: it needs an `actor`, may not hold a scope
   * of `apiKeys.installationScopes`, and is refused with `auth.api_key_limit_reached` once the
   * tenant holds `apiKeys.maxActivePerTenant` active keys. The repository is asked for the row
   * back, and a row that does not carry the tenant is revoked and refused: a repository that
   * ignores the owner would otherwise turn a tenant key into an installation-level one.
   *
   * Once the row is written, `onApiKeyLifecycle` is told `issued`, without being awaited.
   *
   * @param input - Label, scopes, optional expiry, actor and owner.
   * @returns The plaintext key (once) and the stored record.
   * @throws {AuthException} `auth.validation` for a bad label, scope list, expiry, actor or owner;
   *   `auth.api_key_limit_reached` (409) at the per-tenant limit;
   *   `auth.feature_not_configured` (501) when a limit is set and the repository has no `list`;
   *   `auth.internal` when the repository did not store the tenant.
   */
  async issue(input: IssueApiKeyInput): Promise<IssuedApiKey> {
    return checked(await pinned(this.issueFor(undefined, input)))
  }

  /** Issues for `tenant` when there is one, otherwise for the owner the input names, if any. */
  private async issueFor(
    tenant: string | undefined,
    input: IssueApiKeyInput
  ): Promise<IssuedApiKey> {
    const actor = this.validatedActor(input.actor)
    const owner = this.validatedOwner(tenant, input)
    if (owner.tenantId !== undefined && actor === null) throw actorRequired()
    const draft = this.draftOf(input, owner)
    if (owner.tenantId !== undefined) await pinned(this.assertBelowLimit(owner.tenantId))
    const issued = await pinned(this.store(draft, actor, owner))
    this.announce('issued', issued.record, actor, null)
    return checked(issued)
  }

  /** The owner a new key gets: the bound tenant, or what the input names, and the workspace beside it. */
  private validatedOwner(tenant: string | undefined, input: IssueApiKeyInput): KeyOwner {
    const named =
      input.tenantId === undefined ? undefined : this.validatedText('tenantId', input.tenantId)
    if (tenant !== undefined && named !== undefined && named !== tenant) {
      throw validation('tenantId', 'tenantId must be the tenant this call is confined to')
    }
    const tenantId = tenant ?? named
    if (tenantId?.startsWith('~') === true) throw reservedTenant()
    const workspaceId =
      input.workspaceId === undefined
        ? undefined
        : this.validatedText('workspaceId', input.workspaceId)
    if (workspaceId !== undefined && tenantId === undefined) {
      throw validation('workspaceId', 'workspaceId needs a tenantId')
    }
    return {
      ...(tenantId === undefined ? {} : { tenantId }),
      ...(workspaceId === undefined ? {} : { workspaceId })
    }
  }

  /** The label, scopes and expiry validated at one instant; a tenant-owned key may not hold an installation scope. */
  private draftOf(
    input: Pick<IssueApiKeyInput, 'label' | 'scopes' | 'expiresAt'>,
    owner: KeyOwner
  ): KeyDraft {
    const now = this.clock.now()
    const scopes = this.validatedScopes(input.scopes)
    if (
      owner.tenantId !== undefined &&
      scopes.some((scope) => this.options.apiKeys.installationScopes.includes(scope))
    ) {
      throw validation('scopes', 'a tenant-owned key cannot hold an installation-level scope')
    }
    return {
      now,
      scopes,
      label: this.validatedLabel(input.label),
      expiresAt: this.validatedExpiry('expiresAt', input.expiresAt, now)
    }
  }

  /**
   * Throws when one more active key would take the tenant past `apiKeys.maxActivePerTenant`.
   *
   * Counts by paging the repository's `list` through the service's own reading of each row, so a
   * revoked or expired key is not counted and a rotation's overlapping key is. It stops at the
   * limit, so a tenant far over it costs one page, and gives up after `limit + 1` pages: a
   * repository whose pages do not finish within that budget is broken, and a count it cannot
   * finish is not a count to admit on. The count and the write are not atomic, so racing issues can overshoot.
   */
  private async assertBelowLimit(tenant: string): Promise<void> {
    const limit = this.options.apiKeys.maxActivePerTenant
    if (limit === null) return
    let active = 0
    let cursor: string | undefined
    for (let pages = 0; pages <= limit; pages += 1) {
      const page = await pinned(
        this.listFor(tenant, {
          state: 'active',
          limit: MAX_LIST_LIMIT,
          ...(cursor === undefined ? {} : { cursor })
        })
      )
      active += page.items.length
      if (active >= limit) throw new AuthException(AUTH_ERROR_CODES.API_KEY_LIMIT_REACHED)
      if (page.nextCursor === null) return
      cursor = page.nextCursor
    }
    throw new AuthException(AUTH_ERROR_CODES.INTERNAL)
  }

  /**
   * Stores a new key, recording the key it replaces when `rotatedFromId` is given. Private so the
   * provenance of a key can only come from `rotate`, never from a caller of `issue`. The actor
   * arrives already validated, read once by the caller, so the row and the event cannot differ.
   * `owner` is the tenant and workspace of the key being replaced, so a rotation never changes
   * who a key belongs to.
   */
  private async store(
    draft: KeyDraft,
    createdBy: string | null,
    owner: KeyOwner,
    rotatedFromId?: string
  ): Promise<IssuedApiKey> {
    const id = randomUUID()
    const secret = generateApiKeySecret()
    const stored = await pinned(
      this.repository.create({
        id,
        label: draft.label,
        digest: apiKeyDigest(secret, this.options.apiKeys.pepper),
        scopes: draft.scopes,
        createdAt: draft.now,
        expiresAt: draft.expiresAt,
        ...(createdBy === null ? {} : { createdBy }),
        ...(rotatedFromId === undefined ? {} : { rotatedFromId }),
        ...owner
      })
    )
    if (owner.tenantId !== undefined) await pinned(this.confirmOwner(id, owner, createdBy))
    return checked({
      key: formatApiKey(this.options.apiKeys.prefix, id, secret),
      record: summary(stored, draft.now)
    })
  }

  /**
   * Reads the new tenant-owned key back, by its id, and revokes it when the stored row does not
   * carry the owner it was given. The plaintext has not been returned yet, so nobody holds the key.
   */
  private async confirmOwner(id: string, owner: KeyOwner, by: string | null): Promise<void> {
    const row = await pinned(this.repository.findById(id))
    if (
      row !== null &&
      tenantOf(row) === owner.tenantId &&
      (owner.workspaceId === undefined || workspaceOf(row) === owner.workspaceId)
    ) {
      return
    }
    await pinned(this.retire(id, this.clock.now(), by))
    logEvent(this.logger, 'AUTH_API_KEY_OWNER_NOT_STORED')
    throw new AuthException(AUTH_ERROR_CODES.INTERNAL)
  }

  /**
   * Revokes a key now. Revoking an already revoked key succeeds.
   *
   * Once the write lands, `onApiKeyLifecycle` is told `revoked`, without being awaited, unless the
   * key was already revoked. A repository whose `markRevoked` ignores its `by` argument loses
   * `revokedBy`: the event still carries the actor.
   *
   * A tenant-owned key needs an actor, so a call without one reads the key first.
   *
   * @param id - The key's row id.
   * @param actor - Who revokes it, as for {@link IssueApiKeyInput.actor}.
   * @throws {AuthException} `auth.api_key_not_found` when no such key exists;
   *   `auth.validation` for a bad actor, or none for a tenant-owned key.
   */
  async revoke(id: string, actor?: string): Promise<void> {
    await pinned(this.revokeFor(undefined, id, actor))
  }

  /** Revokes any key when `tenant` is `undefined`, otherwise only that tenant's. */
  private async revokeFor(tenant: string | undefined, id: string, actor?: string): Promise<void> {
    const by = this.validatedActor(actor)
    if (!UUID_PATTERN.test(id)) throw new AuthException(AUTH_ERROR_CODES.API_KEY_NOT_FOUND)
    // The event names the key's label and scopes, and a tenant-owned key needs an actor, which only
    // a read can say. Nobody listening, nobody confined and an actor given: no read.
    const reads = tenant !== undefined || by === null || this.hooks?.onApiKeyLifecycle !== undefined
    const before = reads ? await pinned(this.repository.findById(id)) : null
    if (tenant !== undefined && (before === null || before.tenantId !== tenant)) {
      throw new AuthException(AUTH_ERROR_CODES.API_KEY_NOT_FOUND)
    }
    if (before !== null && by === null && tenantOf(before) !== null) throw actorRequired()
    // Judged before the write: an adapter may hand back the very row it then updates.
    const announces = before !== null && before.revokedAt === null
    if (!(await pinned(this.retire(id, this.clock.now(), by)))) {
      throw new AuthException(AUTH_ERROR_CODES.API_KEY_NOT_FOUND)
    }
    if (announces) this.announce('revoked', before, by, before.rotatedFromId ?? null)
  }

  /** Revokes through the repository, handing it `by` only when there is one. */
  private retire(id: string, at: Date, by: string | null): Promise<boolean> {
    return by === null
      ? this.repository.markRevoked(id, at)
      : this.repository.markRevoked(id, at, by)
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
   * `onApiKeyLifecycle` is told `rotated` for the new key once it is written. With an overlap of 0
   * the old key is revoked in the same call and is told `revoked` after that write; with an
   * overlap above 0 the old key only expires later, and no event is sent for it. Nothing is awaited.
   *
   * @param input - The overlap, an optional expiry for the new key and an optional actor.
   * @returns The new key, plaintext once.
   * @throws {AuthException} `auth.validation` for a bad overlap, expiry or actor;
   *   `auth.api_key_not_found` when no ACTIVE key has this id (a revoked or expired key is not
   *   rotated: that would re-issue access nobody holds).
   */
  async rotate(id: string, input: RotateApiKeyInput): Promise<IssuedApiKey> {
    return checked(await pinned(this.rotateFor(undefined, id, input)))
  }

  /** Rotates any key when `tenant` is `undefined`, otherwise only that tenant's. */
  private async rotateFor(
    tenant: string | undefined,
    id: string,
    input: RotateApiKeyInput
  ): Promise<IssuedApiKey> {
    const now = this.clock.now()
    const overlap = input.overlapSeconds
    if (!Number.isInteger(overlap) || overlap < 0 || overlap > API_KEY_MAX_OVERLAP_SECONDS) {
      throw validation(
        'overlapSeconds',
        `overlapSeconds must be an integer from 0 to ${API_KEY_MAX_OVERLAP_SECONDS}`
      )
    }
    const newExpiry = this.validatedExpiry('expiresAt', input.expiresAt, now)
    const by = this.validatedActor(input.actor)

    const old = UUID_PATTERN.test(id) ? await pinned(this.repository.findById(id)) : null
    if (old === null || !isActive(old, now) || (tenant !== undefined && old.tenantId !== tenant)) {
      throw new AuthException(AUTH_ERROR_CODES.API_KEY_NOT_FOUND)
    }
    if (tenantOf(old)?.startsWith('~') === true) throw reservedTenant()
    if (by === null && tenantOf(old) !== null) throw actorRequired()

    const owner = ownerOf(old)
    const draft = this.draftOf(
      {
        label: old.label,
        scopes: old.scopes,
        ...(newExpiry === null ? {} : { expiresAt: newExpiry })
      },
      owner
    )
    const issued = await pinned(this.store(draft, by, owner, old.id))
    this.announce('rotated', issued.record, by, old.id)

    await pinned(this.retireOld(old, now, overlap, by))
    return checked(issued)
  }

  /**
   * Retires the key a rotation replaced: revoked now for an overlap of 0, otherwise given a
   * deadline `overlap` seconds away. Only a revocation is announced.
   */
  private async retireOld(
    old: AuthApiKey,
    now: Date,
    overlap: number,
    by: string | null
  ): Promise<void> {
    if (overlap === 0) {
      if (await pinned(this.retire(old.id, now, by))) {
        this.announce('revoked', old, by, old.rotatedFromId ?? null)
      }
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
    return checked(await pinned(this.listFor(undefined, params)))
  }

  /**
   * Reads one key.
   *
   * @param id - The key's row id.
   * @returns The key without its digest, with its state.
   * @throws {AuthException} `auth.api_key_not_found` when no such key exists.
   */
  async get(id: string): Promise<AuthApiKeySummary> {
    return await pinned(this.getFor(undefined, id))
  }

  /**
   * Key management confined to one tenant. Does no I/O and keeps nothing: it validates the id and
   * returns methods that close over it, so it is cheap to call per request.
   *
   * The tenant must be the one of the AUTHENTICATED session. A tenant id taken from a body, a
   * query or a path lets any caller name another tenant's.
   *
   * @param tenantId - The tenant to confine to: 1 to 128 characters, no control characters.
   * @returns The confined surface.
   * @throws {AuthException} `auth.validation` for a bad tenant id.
   */
  readonly forTenant = (tenantId: string): TenantApiKeys => {
    const tenant = this.validatedText('tenantId', tenantId)
    return freezeObject({
      list: async (params: TenantListApiKeysParams = {}) =>
        checked(await pinned(this.listFor(tenant, params))),
      get: async (id: string) => await pinned(this.getFor(tenant, id)),
      issue: async (input: TenantIssueApiKeyInput) =>
        checked(await pinned(this.issueFor(tenant, input))),
      revoke: async (id: string, actor: string) => {
        await pinned(this.revokeFor(tenant, id, actor))
      },
      rotate: async (id: string, input: TenantRotateApiKeyInput) =>
        checked(await pinned(this.rotateFor(tenant, id, input)))
    })
  }

  /** One page of keys: every owner when `tenant` is `undefined`, otherwise that tenant's alone. */
  private async listFor(
    tenant: string | undefined,
    params: ListApiKeysParams
  ): Promise<ApiKeyPage<AuthApiKeySummary>> {
    const { list } = this.repository
    if (list === undefined) throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    const now = this.clock.now()
    const query = this.validatedListQuery(tenant, params, now)
    const page = await pinned(list.call(this.repository, query))
    // The repository is trusted with the page, not with the filters or the size: a row that does not
    // match, or beyond `limit`, is dropped here. The cursor is the repository's own and is passed on.
    const items = page.items
      .map((row) => summary(row, now))
      .filter(
        (item) =>
          (query.state === 'all' || item.state === query.state) &&
          (query.label === undefined || item.label === query.label) &&
          (query.scope === undefined || item.scopes.includes(query.scope)) &&
          (query.level === undefined || levelOf(item) === query.level) &&
          (query.tenantId === undefined || item.tenantId === query.tenantId) &&
          (query.workspaceId === undefined || item.workspaceId === query.workspaceId)
      )
      .slice(0, query.limit)
    return checked({ items, nextCursor: page.nextCursor })
  }

  /** One key: any owner's when `tenant` is `undefined`, otherwise only that tenant's. */
  private async getFor(tenant: string | undefined, id: string): Promise<AuthApiKeySummary> {
    const row = UUID_PATTERN.test(id) ? await pinned(this.repository.findById(id)) : null
    // A key of another owner is refused as a key that is not there: same code, same message.
    if (row === null || (tenant !== undefined && row.tenantId !== tenant)) {
      throw new AuthException(AUTH_ERROR_CODES.API_KEY_NOT_FOUND)
    }
    return checked(summary(row, this.clock.now()))
  }

  /**
   * The validated query for the repository. A tenant-confined call takes `level` and `tenantId`
   * from `tenant` and ignores whatever the params carry, so a caller that passes another tenant's
   * id anyway still reads only its own.
   */
  private validatedListQuery(
    tenant: string | undefined,
    params: ListApiKeysParams,
    now: Date
  ): ApiKeyListQuery {
    const label = params.label === undefined ? undefined : this.validatedLabel(params.label)
    const scope = this.validatedFilter('scope', params.scope, API_KEY_MAX_LABEL_LENGTH)
    const cursor = this.validatedFilter('cursor', params.cursor, MAX_CURSOR_LENGTH)
    const level = tenant === undefined ? this.validatedListLevel(params.level) : undefined
    const tenantId =
      tenant ?? this.validatedFilter('tenantId', params.tenantId, MAX_OWNER_ID_LENGTH)
    const workspaceId = this.validatedFilter('workspaceId', params.workspaceId, MAX_OWNER_ID_LENGTH)
    return {
      state: this.validatedListState(params.state),
      now,
      limit: this.validatedListLimit(params.limit),
      ...(label === undefined ? {} : { label }),
      ...(scope === undefined ? {} : { scope }),
      ...(cursor === undefined ? {} : { cursor }),
      ...(level === undefined ? {} : { level }),
      ...(tenantId === undefined ? {} : { tenantId }),
      ...(workspaceId === undefined ? {} : { workspaceId })
    }
  }

  private validatedListLevel(level: unknown): ApiKeyLevel | undefined {
    if (level === undefined) return undefined
    if (!LIST_LEVELS.has(level)) throw validation('level', 'level must be installation or tenant')
    return level as ApiKeyLevel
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
    return this.validatedText('label', label)
  }

  /** The actor as given, or `null` when there is none. */
  private validatedActor(actor: unknown): string | null {
    return actor === undefined ? null : this.validatedText('actor', actor)
  }

  private validatedText(field: string, value: unknown): string {
    if (
      typeof value !== 'string' ||
      value.trim().length === 0 ||
      exceedsCodePoints(value, API_KEY_MAX_LABEL_LENGTH) ||
      CONTROL_CHARACTERS.test(value)
    ) {
      throw validation(
        field,
        `${field} must be 1 to ${API_KEY_MAX_LABEL_LENGTH} characters with no control characters`
      )
    }
    return value
  }

  /** Tells the host's hook what was written; never awaited, and a failure is only logged. */
  private announce(
    type: ApiKeyLifecycleEvent['type'],
    row: Pick<AuthApiKey, 'id' | 'label' | 'scopes' | 'expiresAt' | 'tenantId' | 'workspaceId'>,
    actor: string | null,
    rotatedFromId: string | null
  ): void {
    const hook = this.hooks?.onApiKeyLifecycle
    if (hook === undefined) return
    const event: ApiKeyLifecycleEvent = freezeObject({
      type,
      keyId: row.id,
      label: row.label,
      scopes: freezeObject([...row.scopes]),
      actor,
      rotatedFromId,
      expiresAt: row.expiresAt === null ? null : row.expiresAt.toISOString(),
      tenantId: tenantOf(row),
      workspaceId: workspaceOf(row)
    })
    runDetached(this.logger, () => applyFunction(hook, this.hooks, [event]), 'onApiKeyLifecycle')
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

/** The refusal of a tenant id the library reserves for the rate-limit subjects of callers without one. */
function reservedTenant(): AuthException {
  return validation('tenantId', 'tenantId must not start with ~, which the library reserves')
}

function actorRequired(): AuthException {
  return validation('actor', 'actor is required for a tenant-owned key')
}

function validation(field: string, message: string): AuthException {
  return new AuthException(AUTH_ERROR_CODES.VALIDATION, [{ field, message }])
}
