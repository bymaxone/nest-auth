/**
 * @fileoverview The opt-in wiring of the profile route into the root module: its controller and
 * the service that serves it.
 *
 * @layer Module
 */
import type { DynamicModule } from '@nestjs/common'

import { withAccountDeletion } from './account-deletion-wiring'
import type { ModuleWithLists } from './account-deletion-wiring'
import { ProfileController } from './controllers/profile.controller'
import type { ControllerFlags } from './interfaces/controller-flags.interface'
import { ProfileService } from './services/profile.service'

/**
 * Adds the profile route to the module when `controllers.profile` is on, and returns the module
 * unchanged otherwise.
 *
 * The service is exported as well as provided, so a host may rename an account from its own route.
 * It refuses to boot when the user repository implements no `updateProfile`.
 *
 * @param enabled - Whether `controllers.profile` is `true`.
 * @param module - The module definition built from every other flag.
 * @returns The definition with the controller, provider and export appended when enabled.
 */
export function withProfile(enabled: boolean, module: ModuleWithLists): DynamicModule {
  if (!enabled) return module
  return {
    ...module,
    controllers: [...module.controllers, ProfileController],
    providers: [...module.providers, ProfileService],
    exports: [...module.exports, ProfileService]
  }
}

/**
 * Applies the two routes that are each their own opt-in and need no input from the rest of the
 * module: account deletion and the profile.
 *
 * @param flags - The registration's `controllers` flags.
 * @param module - The module definition built from every other flag.
 * @returns The definition with each enabled route added.
 */
export function withOptionalRoutes(flags: ControllerFlags, module: ModuleWithLists): DynamicModule {
  const withDeletion = withAccountDeletion(flags.accountDeletion === true, module)
  return withProfile(flags.profile === true, {
    ...withDeletion,
    controllers: withDeletion.controllers ?? [],
    providers: withDeletion.providers ?? [],
    exports: withDeletion.exports ?? []
  })
}
