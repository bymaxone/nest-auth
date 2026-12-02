/**
 * @fileoverview A stored password-reset record (`pw_reset:`, `pw_vtok:`) for the reset specs.
 * Test-only; excluded from coverage and from the build.
 */

/** The fields of a stored reset record. Typed `unknown` so a spec can store a value of any type. */
interface StoredResetFields {
  userId: unknown
  email: unknown
  tenantId: unknown
  passwordFingerprint: unknown
}

/**
 * A stored reset record, serialised as the service writes it: account `u1` of `tenant1` at
 * `user@example.com`, minted while the account had no password, so its fingerprint is `''`.
 *
 * @param overrides - Fields that replace the defaults.
 * @returns The JSON the service reads back from Redis.
 */
export function storedResetRecord(overrides: Partial<StoredResetFields> = {}): string {
  return JSON.stringify({
    userId: 'u1',
    email: 'user@example.com',
    tenantId: 'tenant1',
    passwordFingerprint: '',
    ...overrides
  })
}
