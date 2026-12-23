/**
 * @fileoverview Public entry of `@bymax-one/nest-auth/testing`: the workspace, API key and user directory
 * conformance kits and their in-memory reference stores (not for production).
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
export { WorkspaceCaseSkipped } from './case-kit'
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
