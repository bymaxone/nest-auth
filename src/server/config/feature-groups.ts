/**
 * @fileoverview Resolution of the option groups that belong to one optional feature each.
 *
 * @layer Config
 */

import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import {
  resolveAccountDeletion,
  type ResolvedAccountDeletionOptions
} from './account-deletion-options'
import { resolveApiKeys } from './api-key-options'
import { resolveEvents, type ResolvedEventsOptions } from './events-options'
import { resolveTenants, type ResolvedTenantsOptions } from './tenants-options'

/** The feature groups with every field present. */
export interface ResolvedFeatureGroups {
  /** The API-key group with defaults applied. */
  apiKeys: Required<NonNullable<BymaxAuthModuleOptions['apiKeys']>>
  /** The event group with defaults applied. */
  events: ResolvedEventsOptions
  /** The account-deletion group with defaults applied. */
  accountDeletion: ResolvedAccountDeletionOptions
  /** The tenant registry group with defaults applied. */
  tenants: ResolvedTenantsOptions
}

/**
 * Resolves the API-key, event, account-deletion and tenant registry groups together.
 *
 * @param user - The options as supplied.
 * @returns The four groups with every field present.
 * @throws {Error} From the group whose value is not accepted.
 */
export function resolveFeatureGroups(user: BymaxAuthModuleOptions): ResolvedFeatureGroups {
  return {
    apiKeys: resolveApiKeys(user.apiKeys),
    events: resolveEvents(user.events),
    accountDeletion: resolveAccountDeletion(user.accountDeletion),
    tenants: resolveTenants(user.tenants)
  }
}
