/**
 * @fileoverview Public entry of `@bymax-one/nest-auth/testing`: the workspace port conformance kit
 * and its in-memory reference store (not for production).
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
