/**
 * @fileoverview The record a pending address change stores under its token, and the questions put to it.
 *
 * @layer Service
 */

import { sha256 } from '../crypto/secure-token'
import type { AuthUser } from '../interfaces/user-repository.interface'
import { parseJson } from '../utils/captured-builtins'
import { passwordHashOrNull } from '../utils/has-password'

/**
 * Stored payload for a pending address change, kept in Redis under `ec:{sha256(token)}`.
 *
 * Held byte-compatible with rust-auth: the two backends share this keyspace, so a change
 * requested through one has to be confirmable through the other.
 */
export interface EmailChangeContext {
  /** The account the change belongs to. */
  userId: string
  /** The address being moved to, already normalized. */
  newEmail: string
  /** The tenant the account belongs to, for the uniqueness re-check at confirm time. */
  tenantId: string
  /**
   * Digest of the password hash in force when the token was minted, or `''` when the account
   * had none. Required: a record without it escapes the binding by omission.
   */
  passwordFingerprint: string
}

/**
 * Whether an unknown value is a stored address-change context.
 *
 * The fingerprint is validated here rather than trusted downstream. The wire contract makes it
 * a required string — the digest, or `''` — so a record without it, or with a number, an object
 * or a `null` under that name, is a record nobody wrote to spec, and it is refused as a whole
 * rather than read field by field. Either one reaching the password binding would skip the check
 * the record exists to carry.
 */
function isEmailChangeContext(value: unknown): value is EmailChangeContext {
  if (typeof value !== 'object' || value === null) return false
  const v = value as Record<string, unknown>
  const fingerprint = v['passwordFingerprint']
  return (
    typeof v['userId'] === 'string' &&
    typeof v['newEmail'] === 'string' &&
    typeof v['tenantId'] === 'string' &&
    typeof fingerprint === 'string'
  )
}

/**
 * Parses a stored context, answering `null` for anything that is not one.
 *
 * @param raw - The stored JSON.
 * @returns The validated record, or `null`.
 */
export function parseEmailChangeContext(raw: string): EmailChangeContext | null {
  let parsed: unknown
  try {
    parsed = parseJson(raw)
  } catch {
    // Deliberately swallowed and deliberately not an early return: an unparsed value stays
    // `undefined` and fails the guard below, which is the same answer by the same route
    // every other malformed record takes.
  }
  return isEmailChangeContext(parsed) ? parsed : null
}

/**
 * Whether the record is still bound to the password the account has.
 *
 * An empty fingerprint is what a writer stores for an account that had no password; it is accepted
 * while the account still has none and refused once it has one, as a token whose password changed.
 * An account with no password cannot match a non-empty fingerprint, and `null` is never equal to a
 * string, so no placeholder stands in for the missing hash: one would read as a comparison that
 * might succeed.
 *
 * @param context - The stored record.
 * @param user - The account it names.
 * @returns `false` when the password changed since the token was minted.
 */
export function isBoundToPassword(
  context: EmailChangeContext,
  user: Pick<AuthUser, 'passwordHash'>
): boolean {
  const stored = context.passwordFingerprint
  const hash = passwordHashOrNull(user)
  if (stored === '' && hash === null) return true
  const current = hash === null ? null : sha256(hash)
  return stored === current
}
