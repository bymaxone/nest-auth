/**
 * Tenant shapes as the server answers them, for the client, React and Next.js entry points.
 *
 * The type mirrors the registry row key for key, with each `Date` as an ISO-8601 string; a spec on the
 * server side compares the two, so a field added on one side only is a red test.
 */

import type { TenantStatus } from '../constants/tenant-statuses'

/** A registered tenant as a response to an operator carries it. */
export interface AuthTenantClient {
  /** The value the resolver returns and the accounts carry. */
  id: string
  /** The tenant's subdomain label, `null` when it is reached only through custom domains. */
  hostLabel: string | null
  /** The full host names the tenant owns. */
  domains: string[]
  /** The name an operator sees. */
  displayName: string
  /** The lifecycle status. */
  status: TenantStatus
  /** ISO-8601 instant. */
  createdAt: string
  /** ISO-8601 instant of the suspension, `null` unless the tenant is suspended, or pending deletion after being suspended. */
  suspendedAt: string | null
  /** ISO-8601 instant at which a scheduled deletion becomes due, `null` unless `status` is `pending_deletion`. */
  deletionScheduledFor: string | null
  /** The host's opaque key/value pairs. */
  metadata: Record<string, string>
  /** Incremented on every write. */
  version: number
}
