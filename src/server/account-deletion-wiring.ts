/**
 * @fileoverview The opt-in wiring of account deletion into the root module: its controller, and
 * the service that serves it and is exported for a host's own route.
 *
 * @layer Module
 */
import type { DynamicModule } from '@nestjs/common'

import { AccountDeletionController } from './controllers/account-deletion.controller'
import { AccountDeletionCancelService } from './services/account-deletion-cancel.service'
import { AccountDeletionService } from './services/account-deletion.service'

/** A module definition whose controller, provider and export lists are all present. */
export type ModuleWithLists = DynamicModule &
  Required<Pick<DynamicModule, 'controllers' | 'providers' | 'exports'>>

/**
 * Adds account deletion to the module when `controllers.accountDeletion` is on, and returns the
 * module unchanged otherwise.
 *
 * The service is exported as well as provided, so a host may drive the deletion from its own route.
 * It refuses to boot when the user repository implements no `delete`.
 *
 * @param enabled - Whether `controllers.accountDeletion` is `true`.
 * @param module - The module definition built from every other flag.
 * @returns The definition with the controller, provider and export appended when enabled.
 * @example
 * ```ts
 * return withAccountDeletion(flags.accountDeletion === true, { module: BymaxAuthModule, ... })
 * ```
 */
export function withAccountDeletion(enabled: boolean, module: ModuleWithLists): ModuleWithLists {
  if (!enabled) return module
  return {
    ...module,
    controllers: [...module.controllers, AccountDeletionController],
    providers: [...module.providers, AccountDeletionService, AccountDeletionCancelService],
    exports: [...module.exports, AccountDeletionService]
  }
}
