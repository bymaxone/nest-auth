/**
 * @fileoverview Verifies a presented service key, taking the same steps for every key.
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
import {
  API_KEY_DUMMY_DIGEST,
  API_KEY_DUMMY_KEY_ID,
  API_KEY_DUMMY_SECRET,
  apiKeyDigest,
  digestsMatch,
  parseApiKey
} from '../crypto/api-key'
import type { AuthApiKey, IApiKeyRepository } from '../interfaces/api-key-repository.interface'
import type { ApiKeyDenyReason } from '../interfaces/auth-hooks.interface'
import { assertRootIsStandard } from '../utils/object-prototype-guard'
import { checked, pinned, PinnedAll } from '../utils/settle'
import type { ApiKeyClock } from './api-key-clock'
import { ApiKeyLastUsedService } from './api-key-last-used.service'

/** Why a key was not accepted. */
export type ApiKeyRejection = Extract<
  ApiKeyDenyReason,
  'missing' | 'malformed' | 'unknown' | 'wrong_secret' | 'revoked' | 'expired'
>

/** The outcome of verifying one presented key. */
export type ApiKeyVerdict =
  | { readonly ok: true; readonly key: AuthApiKey }
  | { readonly ok: false; readonly reason: ApiKeyRejection; readonly key: AuthApiKey | null }

/** Who a key authenticates as: its id and its tenant, `null` for an installation-level key. */
export interface ApiKeyIdentity {
  readonly tenantId: string | null
  readonly keyId: string
}

/**
 * Verifies a presented key against the store.
 *
 * Every call takes the same steps whatever the key is, in this order:
 * parse (substituting a dummy when it does not parse) → read the row (always) → compute the
 * digest → compare in constant time against the row's digest or a dummy → only then decide.
 * No branch leaves before the decision, so an unknown, malformed, wrong, revoked or expired key
 * cannot be told apart by what the library does.
 *
 * @remarks
 * What this does not hide: the store round trip differs in cost for a present and an absent
 * row, and no library can remove that. Pre-verification flood protection is a per-address
 * throttle in front of the guard, documented in the README.
 */
@PinnedAll()
@Injectable()
export class ApiKeyVerifierService {
  constructor(
    @Inject(GUARDED_API_KEY_REPOSITORY) private readonly repository: IApiKeyRepository,
    @Inject(BYMAX_AUTH_API_KEY_CLOCK) private readonly clock: ApiKeyClock,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions,
    @Inject(ApiKeyLastUsedService) private readonly lastUsed: ApiKeyLastUsedService
  ) {}

  /**
   * Verifies the value of the key header.
   *
   * @param header - The header value as the framework delivered it.
   * @returns The verdict. A store fault propagates: the caller fails closed.
   */
  async verify(header: unknown): Promise<ApiKeyVerdict> {
    const { reason, parsed, row, now } = await this.examine(header)
    if (reason !== null) {
      return checked({ ok: false, reason, key: parsed ? row : null })
    }
    // Reaching here means `row` is non-null: `rejection` answers 'unknown' for a null row.
    const key = row as AuthApiKey
    this.lastUsed.record(key.id, now)
    return checked({ ok: true, key })
  }

  /**
   * Names the key a header authenticates as, for a caller that only needs to know who is asking.
   *
   * It takes exactly the steps {@link verify} takes and decides the same way, but records no use and
   * returns neither the digest nor anything derived from the secret.
   *
   * @param header - The header value as the framework delivered it.
   * @returns The key id and its tenant (`null` for an installation-level key), or `null` when the
   * header does not authenticate. A store fault propagates.
   */
  async identityOf(header: unknown): Promise<ApiKeyIdentity | null> {
    const { reason, row } = await this.examine(header)
    if (reason !== null || row === null) return null
    return checked({ tenantId: row.tenantId ?? null, keyId: row.id })
  }

  /**
   * The steps both entry points share, in order: parse (a dummy when it does not parse) → read the
   * row (always) → digest → constant-time compare → read the clock → decide.
   */
  private async examine(header: unknown): Promise<{
    reason: ApiKeyRejection | null
    parsed: boolean
    row: AuthApiKey | null
    now: Date
  }> {
    assertRootIsStandard()
    const parsed = parseApiKey(header, this.options.apiKeys.prefix)
    const keyId = parsed?.keyId ?? API_KEY_DUMMY_KEY_ID
    const secret = parsed?.secret ?? API_KEY_DUMMY_SECRET

    const row = await pinned(this.repository.findById(keyId))

    const computed = apiKeyDigest(secret, this.options.apiKeys.pepper)
    const equal = digestsMatch(computed, row?.digest ?? API_KEY_DUMMY_DIGEST)

    const now = this.clock.now()
    const reason = this.rejection(header, parsed !== null, row, equal, now.getTime())
    return checked({ reason, parsed: parsed !== null, row, now })
  }

  /**
   * The single decision, evaluated after every step above has run.
   *
   * A key is valid strictly before `expiresAt`, and not at all once `revokedAt` is set. The
   * comparisons are written as "is still ahead", so a date the store could not parse (`NaN`, which
   * compares false against everything) reads as lapsed rather than as valid.
   */
  private rejection(
    header: unknown,
    parsed: boolean,
    row: AuthApiKey | null,
    equal: boolean,
    nowMs: number
  ): ApiKeyRejection | null {
    if (!parsed) return header === undefined ? 'missing' : 'malformed'
    if (row === null) return 'unknown'
    if (!equal) return 'wrong_secret'
    if (row.revokedAt !== null) return 'revoked'
    if (row.expiresAt !== null && !(row.expiresAt.getTime() > nowMs)) return 'expired'
    return null
  }
}
