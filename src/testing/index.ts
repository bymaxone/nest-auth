/**
 * @fileoverview Public entry of `@bymax-one/nest-auth/testing`: the workspace, API key and user directory
 * conformance kits (workspace, API key, user directory and platform user) and their in-memory reference
 * stores (not for production). It imports nothing at run time but `node:` built-ins.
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
