/**
 * @fileoverview The line a credential site writes when the resolver of the tenant could not answer.
 *
 * @layer Utility
 */

import type { LoggerService } from '@nestjs/common'

import { logStore } from '../observability/log-event'
import type { StoreOperation } from '../observability/log-event'
import { registrySlotOf } from './registry-tenant-resolver'

/**
 * Writes `AUTH_STORE_FAILED` for an outage the `tenantIdResolver` raised, unless the resolver is a
 * {@link registryTenantResolver}: every outage that one raises has already been logged, and counted,
 * by the tenant gate that serves it, under `tenant_host_lookup`.
 *
 * The caller passes only an outage of the registry or of Redis; any other failure of the resolver
 * is not logged here.
 *
 * @param logger - The logger of the calling site.
 * @param operation - The name the site gives the lookup.
 * @param resolver - The `tenantIdResolver` the module was configured with.
 * @param error - The outage the resolver raised.
 */
export function logBindingOutage(
  logger: Pick<LoggerService, 'log' | 'warn' | 'error'>,
  operation: StoreOperation,
  resolver: unknown,
  error: unknown
): void {
  if (registrySlotOf(resolver) !== undefined) return
  logStore(logger, 'AUTH_STORE_FAILED', operation, error)
}
