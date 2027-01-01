/**
 * @fileoverview The module that carries the administrative services of the `admin` subpath.
 *
 * @layer Admin
 */

import { Module } from '@nestjs/common'
import type {
  DynamicModule,
  InjectionToken,
  ModuleMetadata,
  OptionalFactoryDependency,
  Provider
} from '@nestjs/common'

import {
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_USER_DIRECTORY_REPOSITORY,
  BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY,
  guardUserDirectory,
  guardUserRepository
} from '@bymax-one/nest-auth'
import type {
  IUserDirectoryRepository,
  IPlatformUserRepository,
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
  assertKnownKeys,
  resolveAdminStatuses
} from './admin-options'
import type { AdminStatuses } from './admin-options'
import { AuthAuditExportService } from './audit-export.service'
import { AuthAdminService } from './auth-admin.service'
import { authEventsAdminProviders } from './auth-events-admin-providers'
import { AuthEventsAdminService } from './auth-events-admin.service'
import { PlatformAdminActions } from './platform-admin-actions'
import { PlatformAdminCredentials } from './platform-admin-credentials'
import {
  BYMAX_AUTH_ADMIN_PLATFORM_PROTECTED_ROLE,
  BYMAX_AUTH_ADMIN_PLATFORM_STATUSES,
  BYMAX_AUTH_ADMIN_PLATFORM_USERS,
  readPlatformOptions,
  resolvePlatformProtectedRole
} from './platform-admin-options'
import type { BymaxAuthAdminPlatformOptions } from './platform-admin-options'
import { PlatformAdminService } from './platform-admin.service'
import { guardAdminPlatformUsers } from './platform-user-writes'
import { BYMAX_AUTH_ADMIN_PROTECTED_ROLE, resolveProtectedRole } from './protected-role'
import { TenantAdminActions } from './tenant-admin.actions'
import { TenantAdminService } from './tenant-admin.service'
import { TenantStatusActions } from './tenant-status.actions'
import { workspaceAdminProviders } from './workspace-admin-providers'
import { WorkspaceAdminService } from './workspace-admin.service'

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
  /**
   * The platform plane's own `statuses` and `protectedRole`, held to the same checks against
   * `blockedStatuses` and `roles.platformHierarchy`. Omit it to take the defaults.
   */
  platform?: BymaxAuthAdminPlatformOptions
  /** Makes the module global. Defaults to `false`. */
  isGlobal?: boolean
}

/** The options a `forRootAsync` factory returns: the part of {@link BymaxAuthAdminModuleOptions} that can be late. */
export type BymaxAuthAdminResolvedOptions = Pick<
  BymaxAuthAdminModuleOptions,
  'statuses' | 'protectedRole' | 'platform'
>

/**
 * What `BymaxAuthAdminModule.forRootAsync` takes. `auth` and `isGlobal` stay static because they decide
 * the shape of the module, which is assembled before any factory runs.
 */
export interface BymaxAuthAdminModuleAsyncOptions
  extends Pick<BymaxAuthAdminModuleOptions, 'auth' | 'isGlobal'>, Pick<ModuleMetadata, 'imports'> {
  /** The providers `useFactory` receives, in order. */
  inject?: (InjectionToken | OptionalFactoryDependency)[]
  /**
   * Returns `statuses`, `protectedRole` and `platform`, as `forRoot` takes them; it is held to the same boot checks.
   * The module refuses to boot when the result is not an object, or is an array, or has any other own key: a
   * misspelled `protectedRole` would otherwise leave the default in force without a word.
   * The parameters are typed `never[]` so a factory may declare the types of what it injects,
   * `(config: ConfigService) => ...`: Nest supplies the values.
   */
  useFactory: (
    ...args: never[]
  ) => BymaxAuthAdminResolvedOptions | Promise<BymaxAuthAdminResolvedOptions>
}

/** Injection token of the resolved late options. Not exported from the subpath. */
const ADMIN_LATE_OPTIONS = Symbol('BYMAX_AUTH_ADMIN_LATE_OPTIONS')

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
   * @throws Error naming the key when `options` is not an object or holds a key other than `auth`, `isGlobal`,
   * `statuses`, `protectedRole` and `platform`, or when `statuses` is not an object or holds a key other than
   * `active` and `suspended`; `platform` is held to the same rule.
   */
  static forRoot(options: BymaxAuthAdminModuleOptions): DynamicModule {
    assertKnownKeys(
      options,
      FOR_ROOT_KEYS,
      'BymaxAuthAdminModule: forRoot options must be an object with the key `auth` and the optional keys ' +
        '`isGlobal`, `statuses`, `protectedRole` and `platform`.',
      (key) =>
        `BymaxAuthAdminModule: forRoot received an unknown option '${key}'; ` +
        'it may take only `auth`, `isGlobal`, `statuses`, `protectedRole` and `platform`.'
    )
    return assemble(
      options.auth,
      options.isGlobal,
      [],
      [
        {
          provide: BYMAX_AUTH_ADMIN_PROTECTED_ROLE,
          inject: [BYMAX_AUTH_OPTIONS],
          useFactory: (auth: Pick<ResolvedOptions, 'roles'>): string =>
            resolveProtectedRole(options.protectedRole, auth.roles.hierarchy)
        },
        { provide: BYMAX_AUTH_ADMIN_STATUSES, useValue: resolveAdminStatuses(options.statuses) },
        ...platformProviders(readPlatformOptions(options.platform))
      ]
    )
  }

  /**
   * Registers the administrative services with `statuses`, `protectedRole` and `platform` read from a factory, for a
   * host that takes them from its own asynchronous configuration. The factory's result is held to the same
   * boot checks as `forRoot`'s options.
   *
   * @param options - The registration of the main module, whether this module is global, and the factory.
   * @throws Error naming the key when `options` is not an object or holds a key other than `auth`, `isGlobal`,
   * `imports`, `inject` and `useFactory`; `statuses`, `protectedRole` and `platform` come from the factory.
   */
  static forRootAsync(options: BymaxAuthAdminModuleAsyncOptions): DynamicModule {
    assertKnownKeys(
      options,
      FOR_ROOT_ASYNC_KEYS,
      'BymaxAuthAdminModule: forRootAsync options must be an object with the keys `auth` and `useFactory` and ' +
        'the optional keys `isGlobal`, `imports` and `inject`.',
      (key) =>
        `BymaxAuthAdminModule: forRootAsync received an unknown option '${key}'; it may take only ` +
        '`auth`, `isGlobal`, `imports`, `inject` and `useFactory`, and `statuses`, `protectedRole` and `platform` ' +
        "come from the factory's result."
    )
    return assemble(options.auth, options.isGlobal, options.imports ?? [], [
      {
        provide: ADMIN_LATE_OPTIONS,
        inject: options.inject ?? [],
        useFactory: async (...args: never[]): Promise<LateOptions> => {
          const given = readLateOptions(await options.useFactory(...args))
          return {
            statuses: resolveAdminStatuses(given.statuses),
            protectedRole: given.protectedRole,
            platform: readPlatformOptions(given.platform)
          }
        }
      },
      {
        provide: BYMAX_AUTH_ADMIN_PROTECTED_ROLE,
        inject: [BYMAX_AUTH_OPTIONS, ADMIN_LATE_OPTIONS],
        useFactory: (auth: Pick<ResolvedOptions, 'roles'>, late: LateOptions): string =>
          resolveProtectedRole(late.protectedRole, auth.roles.hierarchy)
      },
      {
        provide: BYMAX_AUTH_ADMIN_STATUSES,
        inject: [ADMIN_LATE_OPTIONS],
        useFactory: (late: LateOptions): AdminStatuses => late.statuses
      },
      ...platformProviders(undefined)
    ])
  }
}

/** The keys `forRoot` reads. */
const FOR_ROOT_KEYS: readonly string[] = [
  'auth',
  'isGlobal',
  'statuses',
  'protectedRole',
  'platform'
]

/** The keys `forRootAsync` reads. */
const FOR_ROOT_ASYNC_KEYS: readonly string[] = [
  'auth',
  'isGlobal',
  'imports',
  'inject',
  'useFactory'
]

/** The keys a `forRootAsync` factory may return. */
const LATE_KEYS: readonly string[] = ['statuses', 'protectedRole', 'platform']

/**
 * Checks what a `forRootAsync` factory returned, and refuses anything but an object whose own keys are
 * `statuses`, `protectedRole` and `platform`. Only key names reach the message, never a value.
 */
function readLateOptions(given: unknown): BymaxAuthAdminResolvedOptions {
  assertKnownKeys(
    given,
    LATE_KEYS,
    'BymaxAuthAdminModule: the forRootAsync factory must return an object with the optional keys ' +
      '`statuses`, `protectedRole` and `platform`.',
    (key) =>
      `BymaxAuthAdminModule: the forRootAsync factory returned an unknown key '${key}'; ` +
      'it may return only `statuses`, `protectedRole` and `platform`.'
  )
  return given
}

/** The late options once resolved. */
interface LateOptions {
  statuses: AdminStatuses
  protectedRole: string | undefined
  platform: BymaxAuthAdminPlatformOptions
}

/**
 * The providers of the platform plane's status names and protected role.
 *
 * @param fixed - The `platform` option of `forRoot`; `undefined` reads the late options of `forRootAsync`.
 */
function platformProviders(fixed: BymaxAuthAdminPlatformOptions | undefined): Provider[] {
  const role = (
    auth: Pick<ResolvedOptions, 'platform' | 'roles'>,
    given: string | undefined
  ): string | undefined => resolvePlatformProtectedRole(given, auth)
  if (fixed !== undefined) {
    // Resolved here, so a misspelled status fails at registration as `statuses` does.
    return [
      {
        provide: BYMAX_AUTH_ADMIN_PLATFORM_STATUSES,
        useValue: resolveAdminStatuses(fixed.statuses, 'platform.statuses')
      },
      {
        provide: BYMAX_AUTH_ADMIN_PLATFORM_PROTECTED_ROLE,
        inject: [BYMAX_AUTH_OPTIONS],
        useFactory: (auth: Pick<ResolvedOptions, 'platform' | 'roles'>): string | undefined =>
          role(auth, fixed.protectedRole)
      }
    ]
  }
  return [
    {
      provide: BYMAX_AUTH_ADMIN_PLATFORM_STATUSES,
      inject: [ADMIN_LATE_OPTIONS],
      useFactory: (late: LateOptions): AdminStatuses =>
        resolveAdminStatuses(late.platform.statuses, 'platform.statuses')
    },
    {
      provide: BYMAX_AUTH_ADMIN_PLATFORM_PROTECTED_ROLE,
      inject: [BYMAX_AUTH_OPTIONS, ADMIN_LATE_OPTIONS],
      useFactory: (
        auth: Pick<ResolvedOptions, 'platform' | 'roles'>,
        late: LateOptions
      ): string | undefined => role(auth, late.platform.protectedRole)
    }
  ]
}

/** The services the module exports; the late-options token and every other provider stay internal. */
const EXPORTED_SERVICES = [
  AdminAuditRunner,
  AuthAdminService,
  AuthAccountAdminService,
  AuthAuditExportService,
  AuthEventsAdminService,
  PlatformAdminService,
  TenantAdminService,
  WorkspaceAdminService
]

/** The module both registrations return: everything but where the late options come from. */
function assemble(
  auth: DynamicModule,
  isGlobal: boolean | undefined,
  imports: NonNullable<ModuleMetadata['imports']>,
  optionProviders: Provider[]
): DynamicModule {
  return {
    module: BymaxAuthAdminModule,
    global: isGlobal === true,
    imports: [auth, ...imports],
    providers: [
      AdminAuditRunner,
      AuthAdminService,
      AuthAccountAdminService,
      AuthAuditExportService,
      AccountActions,
      AccountSessionActions,
      AccountSecurityActions,
      AccountDeletionActions,
      PlatformAdminActions,
      PlatformAdminCredentials,
      PlatformAdminService,
      TenantAdminActions,
      TenantStatusActions,
      TenantAdminService,
      ...workspaceAdminProviders(),
      ...authEventsAdminProviders(),
      ...optionProviders,
      {
        provide: BYMAX_AUTH_ADMIN_DIRECTORY,
        useFactory: (directory?: IUserDirectoryRepository): IUserDirectoryRepository | undefined =>
          directory === undefined ? undefined : guardUserDirectory(directory),
        inject: [{ token: BYMAX_AUTH_USER_DIRECTORY_REPOSITORY, optional: true }]
      },
      {
        provide: BYMAX_AUTH_ADMIN_USERS,
        useFactory: (users: IUserRepository): IUserRepository => guardUserRepository(users),
        inject: [BYMAX_AUTH_USER_REPOSITORY]
      },
      {
        provide: BYMAX_AUTH_ADMIN_PLATFORM_USERS,
        useFactory: (users?: IPlatformUserRepository): IPlatformUserRepository | undefined =>
          users === undefined ? undefined : guardAdminPlatformUsers(users),
        inject: [{ token: BYMAX_AUTH_PLATFORM_USER_REPOSITORY, optional: true }]
      }
    ],
    exports: [...EXPORTED_SERVICES]
  }
}
