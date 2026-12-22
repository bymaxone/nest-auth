/**
 * @fileoverview The module that carries the administrative services of the `admin` subpath.
 *
 * @layer Admin
 */

import { Module } from '@nestjs/common'
import type { DynamicModule } from '@nestjs/common'

import {
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_USER_DIRECTORY_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY,
  guardUserDirectory,
  guardUserRepository
} from '@bymax-one/nest-auth'
import type {
  IUserDirectoryRepository,
  IUserRepository,
  ResolvedOptions
} from '@bymax-one/nest-auth'

import { AccountActions } from './account-actions'
import { AuthAccountAdminService } from './account-admin.service'
import { AccountDeletionActions } from './account-deletion-actions'
import { AccountSecurityActions } from './account-security-actions'
import { AccountSessionActions } from './account-session-actions'
import { AdminAuditRunner } from './admin-audit-runner'
import {
  BYMAX_AUTH_ADMIN_DIRECTORY,
  BYMAX_AUTH_ADMIN_STATUSES,
  BYMAX_AUTH_ADMIN_USERS,
  resolveAdminStatuses
} from './admin-options'
import type { AdminStatuses } from './admin-options'
import { AuthAuditExportService } from './audit-export.service'
import { AuthAdminService } from './auth-admin.service'
import { BYMAX_AUTH_ADMIN_PROTECTED_ROLE, resolveProtectedRole } from './protected-role'

/** What `BymaxAuthAdminModule.forRoot` takes. */
export interface BymaxAuthAdminModuleOptions {
  /**
   * The module `BymaxAuthModule.register` or `registerAsync` returned, the same registration the host
   * imports. The admin services read the hooks and the services of that registration.
   */
  auth: DynamicModule
  /**
   * The status names the account directory reads. `suspended` must be one of the authentication module's
   * `blockedStatuses`, compared case-insensitively, or the module fails at boot once a user directory
   * repository is bound. Defaults to `'active'` and `'suspended'`.
   */
  statuses?: Partial<AdminStatuses>
  /**
   * The role the last non-blocked holder of which cannot be suspended, demoted or deleted. It must be a
   * key of `roles.hierarchy`. Defaults to the role that includes every other; the module fails at boot
   * when none does and none is given.
   */
  protectedRole?: string
  /** Makes the module global. Defaults to `false`. */
  isGlobal?: boolean
}

/**
 * The administrative surface of `@bymax-one/nest-auth`: actions a host's own dashboard or tooling runs
 * on accounts, each audited through `onAdminAction`.
 *
 * It registers no controller and no guard: the host decides who may call, and passes the caller to every
 * method as an actor from its own verified token.
 */
@Module({})
export class BymaxAuthAdminModule {
  /**
   * Registers the administrative services next to an existing `BymaxAuthModule` registration.
   *
   * @param options - The registration of the main module, and whether this module is global.
   */
  static forRoot(options: BymaxAuthAdminModuleOptions): DynamicModule {
    return {
      module: BymaxAuthAdminModule,
      global: options.isGlobal === true,
      imports: [options.auth],
      providers: [
        AdminAuditRunner,
        AuthAdminService,
        AuthAccountAdminService,
        AuthAuditExportService,
        AccountActions,
        AccountSessionActions,
        AccountSecurityActions,
        AccountDeletionActions,
        {
          provide: BYMAX_AUTH_ADMIN_PROTECTED_ROLE,
          inject: [BYMAX_AUTH_OPTIONS],
          useFactory: (auth: Pick<ResolvedOptions, 'roles'>): string =>
            resolveProtectedRole(options.protectedRole, auth.roles.hierarchy)
        },
        { provide: BYMAX_AUTH_ADMIN_STATUSES, useValue: resolveAdminStatuses(options.statuses) },
        {
          provide: BYMAX_AUTH_ADMIN_DIRECTORY,
          useFactory: (
            directory?: IUserDirectoryRepository
          ): IUserDirectoryRepository | undefined =>
            directory === undefined ? undefined : guardUserDirectory(directory),
          inject: [{ token: BYMAX_AUTH_USER_DIRECTORY_REPOSITORY, optional: true }]
        },
        {
          provide: BYMAX_AUTH_ADMIN_USERS,
          useFactory: (users: IUserRepository): IUserRepository => guardUserRepository(users),
          inject: [BYMAX_AUTH_USER_REPOSITORY]
        }
      ],
      exports: [AdminAuditRunner, AuthAdminService, AuthAccountAdminService, AuthAuditExportService]
    }
  }
}
