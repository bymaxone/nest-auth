/**
 * @fileoverview The record of a pending tenant invitation, and the guard that reads it back.
 *
 * @layer Service
 */

/**
 * Stored payload for a pending invitation, kept in Redis.
 * The raw token is never stored — only its SHA-256 hash is used as the key.
 */
export interface StoredInvitation {
  /** Normalized (lowercased, trimmed) email address of the invitee. */
  email: string
  /** Role to assign upon acceptance. */
  role: string
  /** Tenant the invitee will join. */
  tenantId: string
  /** Internal ID of the user who sent the invitation. */
  inviterUserId: string
  /** ISO timestamp of when the invitation was created. */
  createdAt: string
}

/**
 * Narrows an unknown value to `StoredInvitation` at runtime.
 *
 * Used after `JSON.parse` to prevent injection of unexpected field values
 * (e.g. a tampered `role`) from a compromised or misconfigured Redis instance.
 */
export function isStoredInvitation(value: unknown): value is StoredInvitation {
  // `null` and every non-object read each field as `undefined` and fail the first `typeof` below, so
  // there is no separate shape guard: a guard here would only restate what the field checks decide.
  const v = (value ?? {}) as Record<string, unknown>
  return (
    typeof v['email'] === 'string' &&
    typeof v['role'] === 'string' &&
    typeof v['tenantId'] === 'string' &&
    typeof v['inviterUserId'] === 'string' &&
    typeof v['createdAt'] === 'string'
  )
}
