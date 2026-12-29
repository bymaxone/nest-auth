/**
 * @fileoverview The option groups that each belong to one optional feature, gathered so the
 * module options extend them as one.
 *
 * @layer Interface
 */

import type { WithAccountDeletionOption } from './account-deletion-options.interface'
import type { WithAuthEventsOption } from './auth-events-options.interface'
import type { WithTenantsOption } from './tenants-options.interface'

/** Adds the `events`, `accountDeletion` and `tenants` options to the module options. */
export interface WithFeatureOptions
  extends WithAuthEventsOption, WithAccountDeletionOption, WithTenantsOption {}
