/**
 * @fileoverview The preimages the one-time-code records and the dashboard login counters are
 * HMACed over: a tenant and an address.
 * @layer Constants
 */

/**
 * The subject of a one-time-code record: the tenant, length-prefixed, then the address.
 *
 * The tenant and the address are both free text, so a bare `:` between them is not injective —
 * tenant `a` with address `b:c@x` and tenant `a:b` with address `c@x` meet at one preimage, and one
 * tenant's lookup then resolves another's record. The length prefix, in UTF-8 bytes because
 * rust-auth counts bytes where JavaScript counts UTF-16 units, tells a reader exactly where the
 * tenant ends. The address comes last and carries no prefix, since nothing follows it.
 *
 * Pinned by `conformance/wire-contract.json` (`identifierPreimages.otpRecord`) and shared
 * byte-for-byte with rust-auth, which reads and writes the same records.
 *
 * @param tenantId - The tenant the code was issued under.
 * @param email - The canonicalized address.
 * @returns The preimage to HMAC with the library's identifier key.
 * @example
 * ```ts
 * otpRecordSubject('tenant-a', 'user@example.com') // '8:tenant-a:user@example.com'
 * ```
 */
export function otpRecordSubject(tenantId: string, email: string): string {
  return `${Buffer.byteLength(tenantId, 'utf8')}:${tenantId}:${email}`
}

/**
 * The subject of a dashboard account's login-failure counter: the plane, then the tenant,
 * length-prefixed, then the address.
 *
 * The plane keeps a tenant literally named `platform` out of the platform plane's own counter, and
 * the length prefix keeps two (tenant, address) pairs from sharing a preimage when either one
 * contains the separator. The address comes last and carries no prefix.
 *
 * Pinned by `conformance/wire-contract.json` (`identifierPreimages.dashboard`) and shared
 * byte-for-byte with rust-auth.
 *
 * @param tenantId - The resolved tenant.
 * @param email - The canonicalized address.
 * @returns The preimage to HMAC with the library's identifier key.
 * @example
 * ```ts
 * dashboardLockoutSubject('tenant-a', 'user@example.com') // 'dashboard:8:tenant-a:user@example.com'
 * ```
 */
export function dashboardLockoutSubject(tenantId: string, email: string): string {
  return `dashboard:${Buffer.byteLength(tenantId, 'utf8')}:${tenantId}:${email}`
}
