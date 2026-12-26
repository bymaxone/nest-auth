/**
 * @fileoverview The provider of the event log administration, kept apart from the module so the module names it in one line.
 *
 * The service is registered whenever the admin module is. With `events.enabled` off, or no repository bound, its reads
 * answer `501 auth.feature_not_configured` and `describeConfig` reports an unconfigured store.
 *
 * @layer Admin
 */

import type { Provider } from '@nestjs/common'

import { BYMAX_AUTH_EVENT_REPOSITORY, BYMAX_AUTH_OPTIONS } from '@bymax-one/nest-auth'
import type { IAuthEventRepository, ResolvedOptions } from '@bymax-one/nest-auth'

import { AdminAuditRunner } from './admin-audit-runner'
import { AuthEventsAdminService } from './auth-events-admin.service'

/**
 * The providers `BymaxAuthAdminModule` adds for the event log administration.
 *
 * @returns The service.
 */
export function authEventsAdminProviders(): Provider[] {
  return [
    {
      provide: AuthEventsAdminService,
      useFactory: (
        options: ResolvedOptions,
        store: IAuthEventRepository | undefined,
        audit: AdminAuditRunner
      ): AuthEventsAdminService => new AuthEventsAdminService(options, store, audit),
      inject: [
        BYMAX_AUTH_OPTIONS,
        { token: BYMAX_AUTH_EVENT_REPOSITORY, optional: true },
        AdminAuditRunner
      ]
    }
  ]
}
