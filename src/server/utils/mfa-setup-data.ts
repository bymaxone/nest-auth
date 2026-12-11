/**
 * @fileoverview The pending-setup record an MFA enrolment parks in Redis, and the two parsers that
 * refuse a corrupted one with the same opaque `MFA_SETUP_REQUIRED` an absent one gets.
 *
 * @layer Utility
 */

import type { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { logEvent } from '../observability/log-event'
import { parseJson } from './captured-builtins'

/**
 * Shape stored in Redis during a pending MFA setup.
 *
 * `encryptedSecret` and `encryptedPlainCodes` are both AES-256-GCM encrypted so
 * that a Redis compromise during the 10-minute setup window does not expose the
 * TOTP secret or plain-text recovery codes.
 *
 * @internal
 */
export interface MfaSetupData {
  /** AES-256-GCM encrypted Base32 TOTP secret. */
  encryptedSecret: string
  /** Keyed HMAC-SHA-256 digests of the recovery codes (stored in the DB after enable). */
  hashedCodes: string[]
  /**
   * AES-256-GCM encrypted JSON array of plain-text recovery codes.
   * Stored only to support idempotent re-display within the setup window.
   */
  encryptedPlainCodes: string
}

/**
 * Whether an unknown value is a well-formed {@link MfaSetupData}.
 *
 * @param value - The `JSON.parse` result.
 * @returns `true` when every field is present and correctly typed.
 */
function isMfaSetupData(value: unknown): value is MfaSetupData {
  // Only `undefined` (a payload that did not parse) and `null` are stopped before the field reads,
  // because taking a property off either throws. Any other primitive answers `undefined` to every
  // read below, which the conjunction refuses.
  if (value === undefined || value === null) return false
  const v = value as Record<string, unknown>
  return (
    typeof v['encryptedSecret'] === 'string' &&
    typeof v['encryptedPlainCodes'] === 'string' &&
    Array.isArray(v['hashedCodes']) &&
    v['hashedCodes'].every((code) => typeof code === 'string')
  )
}

/**
 * Parses stored JSON, recording a payload that does not parse instead of throwing.
 *
 * The caller's refusal is deliberately opaque — it must learn nothing about the payload's
 * structure — so this event is the only trace of a stored value that was downgraded or written
 * wrong by an internal bug. Both are things an operator needs to see, and neither is visible
 * anywhere else.
 *
 * @param raw - The stored JSON.
 * @param logger - Where an unparseable payload is recorded.
 * @param kind - Which payload this is, for the event.
 * @returns The parsed value, or `undefined` when `raw` is not JSON, which every caller's shape
 *   check then refuses with the same answer as any other malformed value.
 */
function parseRecorded(raw: string, logger: Logger, kind: 'setup' | 'recovery_codes'): unknown {
  try {
    return parseJson(raw)
  } catch {
    logEvent(logger, 'AUTH_MFA_SETUP_PAYLOAD_INVALID', { kind })
    return undefined
  }
}

/**
 * Safely parses a Redis-stored {@link MfaSetupData} JSON payload.
 *
 * A corrupted or tampered Redis value would otherwise raise an unhandled
 * `SyntaxError` from the service boundary (uncaught 500). We translate the
 * failure into an opaque `MFA_SETUP_REQUIRED`, which mirrors the response
 * the caller would receive if the key were absent — preventing an attacker
 * with Redis write access from distinguishing "no setup pending" from
 * "setup payload corrupted".
 *
 * @param raw - The stored JSON.
 * @param logger - Where the refusal is recorded.
 * @returns The validated record.
 */
export function parseSetupData(raw: string, logger: Logger): MfaSetupData {
  const parsed = parseRecorded(raw, logger, 'setup')
  // The shape is checked, not asserted. `hashedCodes` missing would enable MFA on an
  // account with no recovery codes at all — a lockout waiting to happen that the user
  // discovers only when they lose their authenticator. `rust-auth` deserializes into a
  // struct with every field required, so a record like that is refused there too.
  if (!isMfaSetupData(parsed)) {
    throw new AuthException(AUTH_ERROR_CODES.MFA_SETUP_REQUIRED)
  }
  return parsed
}

/**
 * Safely parses the AES-decrypted JSON array of plain-text recovery codes.
 *
 * A decrypted value that fails JSON parsing indicates either a downgrade of
 * the stored payload (highly unlikely, since AES-GCM authenticates the
 * ciphertext) or an internal bug. Both cases are surfaced opaquely as
 * `MFA_SETUP_REQUIRED` so callers do not learn structural details of the
 * encrypted payload.
 *
 * @param raw - The decrypted JSON.
 * @param logger - Where the refusal is recorded.
 * @returns The plain recovery codes.
 */
export function parsePlainRecoveryCodes(raw: string, logger: Logger): string[] {
  // AES-GCM authenticates the ciphertext, so a decrypted value that will not parse means the
  // plaintext itself was written wrong: an internal bug, and otherwise silent.
  const parsed = parseRecorded(raw, logger, 'recovery_codes')
  if (!Array.isArray(parsed) || parsed.some((code) => typeof code !== 'string')) {
    throw new AuthException(AUTH_ERROR_CODES.MFA_SETUP_REQUIRED)
  }
  return parsed as string[]
}
