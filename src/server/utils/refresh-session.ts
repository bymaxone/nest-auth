/**
 * @fileoverview The session record stored under each refresh token, and how it is read and built.
 *
 * @layer Utility
 */

import type { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { logEvent } from '../observability/log-event'
import { parseJson } from './captured-builtins'

/**
 * Session record stored in Redis for each active refresh token.
 */
export interface RefreshSession {
  userId: string
  /** Empty string for platform admin sessions (platform admins have no tenant). */
  tenantId: string
  role: string
  device: string
  ip: string
  createdAt: string
  /**
   * The refresh-token **family** (login lineage) this session belongs to.
   *
   * Minted at login and inherited unchanged by every rotation, so all descendants of one
   * login share it. It is the unit of reuse-detection revocation: replaying an
   * already-consumed refresh token past its grace window revokes the whole family, not the
   * user's other legitimate devices.
   *
   * Empty only on the placeholder a replayed token produces, which is never stored. Such a
   * record is never a reuse-revocation target, and the field is omitted from the wire when
   * empty so the stored bytes match what rust-auth writes.
   */
  familyId: string
  /**
   * When the **family** was born — the moment of the login this session descends from, as an
   * ISO-8601 string.
   *
   * Distinct from `createdAt`, which is this session's own creation and is reset on every
   * rotation. Carried unchanged through the lineage so the absolute-lifetime cap has something
   * to measure: without it, a client rotating every fifteen minutes renews its lifetime
   * forever and a session established once never has to be established again.
   *
   * Absent on a record written before the field existed; such a session is simply not capped.
   */
  familyCreatedAt: string
  /**
   * Whether MFA is enabled on the account at the time the session was created.
   *
   * Persisted so that `buildRotatedResult` can propagate the correct value into
   * rotated access tokens. Without this, `mfaEnabled` would be reset to `false`
   * on every rotation, silently disabling `MfaRequiredGuard` for MFA-enabled users
   * after their first token refresh.
   *
   * Persisted so the session that was established WITH its second factor keeps it across rotation.
   */
  mfaEnabled: boolean
  /**
   * Whether this session was established by completing the MFA challenge.
   *
   * Written only when `true` and read back as `false` when absent, so a record without the field,
   * or a session opened without the challenge, rotates without the factor. Rotation copies
   * it forward: the lineage was authenticated with the second factor once, and `MfaRequiredGuard`
   * must not demand it again every time the access token ages out. Enabling or disabling MFA ends
   * every session, so a surviving session is one whose factor has not changed.
   */
  mfaVerified?: boolean
}

/**
 * Parses and validates a Redis session JSON string.
 *
 * Guards against malformed JSON (e.g. from a key collision with another process)
 * and against missing required fields that would produce JWTs with `undefined` claims.
 *
 * @throws {@link AuthException} with `REFRESH_TOKEN_INVALID` if the JSON is invalid
 *   or missing required `userId` / `role` fields.
 */
export function parseRefreshSession(json: string, logger: Logger): RefreshSession {
  let parsed: unknown
  try {
    parsed = parseJson(json)
  } catch {
    logEvent(logger, 'AUTH_RECORD_INVALID', { record: 'session_json' })
    // Stryker disable CallExpression: equivalent — the warn above has already been emitted, and with this throw deleted `parsed` stays undefined, so the shape check immediately below refuses the record with the identical AuthException and code.
    // No test can separate the two: same log line, same error, same ordering. Verified by
    // deleting it and running the suite. Block form because the reason wraps, and a wrapped
    // `next-line` binds to its own continuation rather than to the statement.
    throw new AuthException(AUTH_ERROR_CODES.REFRESH_TOKEN_INVALID)
  }
  // Stryker restore CallExpression
  // `null`, `undefined` and a non-object read every field as `undefined`, so the field checks
  // below refuse them; there is no separate shape guard to restate that.
  const rec = (parsed ?? {}) as Record<string, unknown>
  if (typeof rec['userId'] !== 'string' || typeof rec['role'] !== 'string') {
    throw new AuthException(AUTH_ERROR_CODES.REFRESH_TOKEN_INVALID)
  }
  // `mfaEnabled` is required, deliberately. Defaulting a missing value to `false` would turn
  // a truncated or corrupt record into a silent second-factor bypass: the gate refuses only a
  // token whose claims say `mfaEnabled && !mfaVerified`, so an absent field reads as "no
  // second factor here" and the rotated token clears every MFA-gated route. Refusing the
  // record costs the holder a login; defaulting it costs the account.
  if (typeof rec['mfaEnabled'] !== 'boolean') {
    throw new AuthException(AUTH_ERROR_CODES.REFRESH_TOKEN_INVALID)
  }
  return withOptionalFields(parsed as RefreshSession, rec, rec['mfaEnabled'])
}

/**
 * Completes a validated session record with its optional fields, each read strictly.
 *
 * @param parsed - The stored record, already shape-checked by {@link parseRefreshSession}.
 * @param rec - The same record as untyped keys, for the strict reads.
 * @param mfaEnabled - The validated required flag.
 * @returns The record with `familyId`, `familyCreatedAt` and `mfaVerified` normalized.
 */
function withOptionalFields(
  parsed: RefreshSession,
  rec: Record<string, unknown>,
  mfaEnabled: boolean
): RefreshSession {
  // The family, by contrast, is genuinely optional: the placeholder record a replay produces
  // carries none, and the contract omits the key rather than writing an empty string. Absent
  // reads as "no family", which skips the family bookkeeping — a real state, not a missing
  // one.
  const familyId = typeof rec['familyId'] === 'string' ? rec['familyId'] : ''
  // Same for the birth time: no family means no cap to measure from, and the session still
  // ages out under the refresh lifetime like any other.
  const familyCreatedAt = typeof rec['familyCreatedAt'] === 'string' ? rec['familyCreatedAt'] : ''
  // Read back strictly: only the literal `true` counts, so a corrupt value can never read as verified.
  const { mfaVerified: _stored, ...record } = parsed
  return {
    ...record,
    mfaEnabled,
    familyId,
    familyCreatedAt,
    ...(rec['mfaVerified'] === true ? { mfaVerified: true } : {})
  }
}

/**
 * Constructs a session record from identity fields and request metadata.
 *
 * @param userId - Internal user ID for whom the session is being created.
 * @param tenantId - Tenant ID scoping the session. Empty string for platform admin sessions.
 * @param role - Role claim to persist in the session record.
 * @param ip - Client IP address for session audit metadata.
 * @param device - Human-readable device description (parsed from User-Agent).
 * @param mfaEnabled - Whether MFA is enabled on the account at session creation time.
 * @param familyId - Login lineage this session belongs to; `''` when it belongs to none.
 * @param familyCreatedAt - Birth of the lineage, carried unchanged through every rotation.
 * @param mfaVerified - Whether the session was established by completing the MFA challenge.
 */
export function buildRefreshSession(
  userId: string,
  tenantId: string,
  role: string,
  ip: string,
  device: string,
  mfaEnabled: boolean,
  familyId: string,
  familyCreatedAt: string = new Date().toISOString(),
  mfaVerified = false
): RefreshSession {
  return {
    userId,
    tenantId,
    role,
    device,
    ip,
    createdAt: new Date().toISOString(),
    mfaEnabled,
    familyId,
    familyCreatedAt,
    ...(mfaVerified ? { mfaVerified: true } : {})
  }
}

/**
 * Refuses to rotate a dashboard session whose record names no tenant.
 *
 * `parseSession` validates `userId`, `role` and `mfaEnabled` but not `tenantId`, so a record
 * written before the index carried one reaches here with the field absent. Rotating it would do
 * two wrong things at once: write the new session under `dashboard:9:undefined:{userId}`, an
 * index belonging to no tenant and swept by no revoke-all, and mint an access token with no
 * tenant claim — which every dashboard guard then refuses, so the caller gets a session that
 * cannot be used and cannot be revoked.
 *
 * Refusing is the same answer the migration note gives: a pre-upgrade session dies and the user
 * signs in again. That is a cost; rotating into a keyspace nobody sweeps is a hole.
 *
 * The platform plane is exempt — its subject carries no tenant segment by design.
 *
 * @param session - The seed session read from the presented token.
 * @throws {@link AuthException} with `REFRESH_TOKEN_INVALID`, indistinguishable from any other
 *   invalid refresh: the remedy is the same and the difference would only tell a token holder
 *   how old the record is.
 */
export function assertRotatableTenant(session: RefreshSession): void {
  // Only a record that NAMES a user is judged. `readSeedSession` answers a placeholder with an
  // empty identity when the live key is gone, and that placeholder is how the grace-window path
  // is reached — refusing it here would turn every grace recovery into an invalid refresh.
  if (session.userId === '') return
  if (session.tenantId === undefined || session.tenantId === '') {
    throw new AuthException(AUTH_ERROR_CODES.REFRESH_TOKEN_INVALID)
  }
}
