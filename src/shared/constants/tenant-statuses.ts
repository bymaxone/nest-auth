/**
 * @fileoverview The closed vocabulary of a tenant's lifecycle, shared by the server and the clients.
 *
 * @layer Shared
 */

/**
 * The statuses a registered tenant can hold. `active` is the only one that may sign anyone in;
 * `suspended` and `pending_deletion` are refused by the tenant gate with `auth.tenant_suspended`.
 */
export const TENANT_STATUSES = ['active', 'suspended', 'pending_deletion'] as const

/** One of {@link TENANT_STATUSES}. */
export type TenantStatus = (typeof TENANT_STATUSES)[number]
