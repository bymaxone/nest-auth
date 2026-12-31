/**
 * @fileoverview Public entry of `@bymax-one/nest-auth/testing`: the workspace, API key, user directory,
 * tenant registry, platform user and authentication event conformance kits and their in-memory reference stores (not for production).
 *
 * @layer Testing
 */

export {
  runWorkspacePortConformance,
  workspacePortConformanceCases,
  workspaceConformanceCaseNames
} from './workspace-conformance'
export {
  ApiKeyCaseSkipped,
  apiKeyConformanceCaseNames,
  apiKeyPortConformanceCases,
  runApiKeyPortConformance
} from './api-key-conformance'
export type {
  ApiKeyCaseResult,
  ApiKeyCaseStatus,
  ApiKeyConformanceCase,
  ApiKeyConformanceOptions,
  ApiKeyConformanceReport,
  ApiKeyPortAdapter
} from './api-key-conformance'
export {
  runUserDirectoryPortConformance,
  userDirectoryConformanceCaseNames,
  userDirectoryPortConformanceCases
} from './user-directory-conformance'
export { UserDirectoryCaseSkipped } from './user-directory-case-kit'
export { createInMemoryUserDirectoryStore } from './in-memory-user-directory-store'
export type { InMemoryUserDirectoryStore } from './in-memory-user-directory-store'
export type {
  UserDirectoryCaseResult,
  UserDirectoryCaseStatus,
  UserDirectoryConformanceCase,
  UserDirectoryConformanceOptions,
  UserDirectoryConformanceReport,
  UserDirectoryPortAdapter,
  UserDirectorySeed,
  UserDirectoryVocabulary
} from './user-directory-conformance.types'
export {
  platformUserConformanceCaseNames,
  platformUserPortConformanceCases,
  runPlatformUserPortConformance
} from './platform-user-conformance'
export { PlatformUserCaseSkipped } from './platform-user-case-kit'
export { createInMemoryPlatformUserStore } from './in-memory-platform-user-store'
export type {
  InMemoryPlatformUserStore,
  InMemoryPlatformUserStoreOptions
} from './in-memory-platform-user-store'
export type {
  PlatformUserCaseResult,
  PlatformUserCaseStatus,
  PlatformUserConformanceCase,
  PlatformUserConformanceOptions,
  PlatformUserConformanceReport,
  PlatformUserPortAdapter,
  PlatformUserSeed,
  PlatformUserVocabulary
} from './platform-user-conformance.types'
export { WorkspaceCaseSkipped } from './case-kit'
export {
  runWorkspaceDirectoryConformance,
  workspaceDirectoryCaseNames,
  workspaceDirectoryConformanceCases
} from './workspace-directory-conformance'
export { createInMemoryWorkspaceStore } from './in-memory-workspace-store'
export type { InMemoryWorkspaceStore } from './in-memory-workspace-store'
export type {
  WorkspaceCaseResult,
  WorkspaceCaseStatus,
  WorkspaceConformanceCase,
  WorkspaceConformanceOptions,
  WorkspaceConformanceReport,
  WorkspacePortAdapter,
  WorkspacePortHooks
} from './workspace-conformance.types'

// Tenant registry: the port's conformance kit and an in-memory reference registry.
export {
  runTenantRegistryPortConformance,
  tenantRegistryConformanceCaseNames,
  tenantRegistryPortConformanceCases
} from './tenant-registry-conformance'
export { TenantRegistryCaseSkipped } from './tenant-registry-case-kit'
export { createInMemoryTenantRegistry } from './in-memory-tenant-registry'
export type { InMemoryTenantRegistry } from './in-memory-tenant-registry'
export type {
  TenantRegistryCaseResult,
  TenantRegistryCaseStatus,
  TenantRegistryConformanceCase,
  TenantRegistryConformanceOptions,
  TenantRegistryConformanceReport,
  TenantRegistryPortAdapter
} from './tenant-registry-conformance.types'
export {
  runUserDeletionPortConformance,
  userDeletionConformanceCaseNames,
  userDeletionPortConformanceCases
} from './user-deletion-conformance'
export { UserDeletionCaseSkipped } from './user-deletion-case-kit'
export { createInMemoryUserDeletionStore } from './in-memory-user-deletion-store'
export type { InMemoryUserDeletionStore } from './in-memory-user-deletion-store'
export type {
  UserDeletionCaseResult,
  UserDeletionCaseStatus,
  UserDeletionConformanceCase,
  UserDeletionConformanceOptions,
  UserDeletionConformanceReport,
  UserDeletionPortAdapter,
  UserDeletionRepository,
  UserDeletionSeed
} from './user-deletion-conformance.types'

// Authentication events: the port's conformance kit and an in-memory reference store.
export {
  authEventConformanceCaseNames,
  authEventPortConformanceCases,
  runAuthEventPortConformance
} from './auth-event-conformance'
export { AuthEventCaseSkipped } from './auth-event-case-kit'
export { createInMemoryAuthEventStore } from './in-memory-auth-event-store'
/** The in-memory authentication event store's type. */
export type { InMemoryAuthEventStore } from './in-memory-auth-event-store'
/** The authentication event kit's result, case, option, report and adapter types. */
export type {
  AuthEventCaseResult,
  AuthEventCaseStatus,
  AuthEventConformanceCase,
  AuthEventConformanceOptions,
  AuthEventConformanceReport,
  AuthEventPortAdapter
} from './auth-event-conformance.types'
