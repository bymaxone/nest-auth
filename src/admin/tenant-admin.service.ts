/**
 * The administrative surface of the tenant registry: which tenants exist and in what state.
 *
 * Layer: service.
 *
 * Every method but `describeConfig()` takes the caller as an argument and refuses
 * a caller that is not a platform administrator or a named system caller. `describeConfig()` takes no
 * actor and shows which registry methods are implemented, so the host decides who may see it. There is
 * no HTTP route: a host mounts thin controllers behind its own platform-plane guard.
 */
import { Inject, Injectable, Optional } from '@nestjs/common'

import {
  AUTH_ERROR_CODES,
  AuthException,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_TENANT_REGISTRY
} from '@bymax-one/nest-auth'
import type { AuthTenant, ITenantRegistry, ResolvedOptions, TenantPage } from '@bymax-one/nest-auth'
import type { TenantStatus } from '@bymax-one/nest-auth'

import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from './account-admin-input'
import { assertActor } from './admin-actor'
import type { AdminActorInput } from './admin-actor'
import { readTenantId, readTenantPage as readPageInput } from './tenant-admin-input'
import type { TenantListInput } from './tenant-admin-input'
import { askRegistry, requireMethod, requireRegistry } from './tenant-admin-port'
import { readTenant, readTenantCounts, readTenantPage } from './tenant-admin-rows'
import { TenantAdminActions } from './tenant-admin.actions'
import type { CreateTenantInput, UpdateTenantInput } from './tenant-admin.actions'
import { TenantStatusActions } from './tenant-status.actions'
import type {
  ScheduleTenantDeletionInput,
  SuspendTenantInput,
  TenantIdInput
} from './tenant-status.actions'

/** Only a platform administrator or a named system caller reaches this surface. */
const SCOPE = { platformOnly: true, system: true } as const

/** What the tenant administration can do in this deployment. */
export interface TenantAdminConfig {
  /** Whether a registry is bound. */
  isRegistryConfigured: boolean
  /** Whether the registry implements `list`. */
  canList: boolean
  /** Whether the registry implements `countByStatus`. */
  canCount: boolean
  /** Whether the registry implements `create`. Reports the registry method only: a write also needs `onAdminAction`. */
  canCreate: boolean
  /** Whether the registry implements `update`. Reports the registry method only: a write also needs `onAdminAction`. */
  canUpdate: boolean
  /** The mode of `tenants.mode`. */
  mode: ResolvedOptions['tenants']['mode']
  maxPageSize: number
  defaultPageSize: number
}

/** The administrative reads on the tenant registry. */
@Injectable()
export class TenantAdminService {
  constructor(
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: Pick<ResolvedOptions, 'tenants'>,
    @Optional()
    @Inject(BYMAX_AUTH_TENANT_REGISTRY)
    private readonly registry: ITenantRegistry | null | undefined,
    @Inject(TenantAdminActions) private readonly actions: TenantAdminActions,
    @Inject(TenantStatusActions) private readonly statuses: TenantStatusActions
  ) {}

  /**
   * Reports what this deployment can do with tenants.
   *
   * @returns Whether a registry is bound, which optional methods it implements, the page bounds and
   *   the mode. It carries no secret.
   */
  describeConfig(): TenantAdminConfig {
    return {
      isRegistryConfigured: this.registry != null,
      canList: typeof this.registry?.list === 'function',
      canCount: typeof this.registry?.countByStatus === 'function',
      canCreate: this.actions.canCreate(),
      canUpdate: this.actions.canUpdate(),
      mode: this.options.tenants.mode,
      maxPageSize: MAX_PAGE_SIZE,
      defaultPageSize: DEFAULT_PAGE_SIZE
    }
  }

  /**
   * Lists tenants, newest first.
   *
   * @param params - Optional `status`, `search`, `cursor` and `limit` (1..100, default 25).
   * @param actor - A platform administrator or a system caller.
   * @returns One page and the cursor of the next.
   * @throws {@link AuthException} `auth.forbidden`, `auth.validation`, `auth.feature_not_configured`
   *   when no registry is bound or it has no `list`, `auth.internal` for a malformed answer, and
   *   `auth.tenant_registry_unavailable` when the registry fails.
   *   A named parameter (`status`, `search`, `cursor`, `limit`) that is an own accessor or an inherited value is refused with `auth.validation`, and the getter never runs.
   */
  async listTenants(
    params: TenantListInput | undefined,
    actor: AdminActorInput
  ): Promise<TenantPage> {
    assertActor(actor, SCOPE)
    const list = requireMethod(this.registry, 'list', (registry) => registry.list)
    const page = readPageInput(params)
    return readTenantPage(await askRegistry(() => list(page)), page.limit)
  }

  /**
   * Reads one tenant, whatever its status.
   *
   * @param input - `{ tenantId }`.
   * @param actor - A platform administrator or a system caller.
   * @returns The tenant.
   * @throws {@link AuthException} `auth.tenant_not_found` when there is none, plus the refusals of
   *   {@link TenantAdminService.listTenants}.
   */
  async getTenant(input: { tenantId: string }, actor: AdminActorInput): Promise<AuthTenant> {
    assertActor(actor, SCOPE)
    const registry = requireRegistry(this.registry)
    const id = readTenantId(input)
    const row = await askRegistry(() => registry.findById(id))
    if (row === null) throw new AuthException(AUTH_ERROR_CODES.TENANT_NOT_FOUND)
    return readTenant(row)
  }

  /**
   * Counts the tenants in each status.
   *
   * @param actor - A platform administrator or a system caller.
   * @returns A count for each of the three statuses.
   * @throws {@link AuthException} as {@link TenantAdminService.listTenants}.
   */
  async countTenants(actor: AdminActorInput): Promise<Record<TenantStatus, number>> {
    assertActor(actor, SCOPE)
    const count = requireMethod(
      this.registry,
      'countByStatus',
      (registry) => registry.countByStatus
    )
    return readTenantCounts(await askRegistry(() => count()))
  }

  /**
   * Creates a tenant in the `active` status.
   *
   * @param input - `id`, `displayName` and optionally `hostLabel`, `domains` and `metadata`.
   * @param actor - A platform administrator or a system caller.
   * @returns The stored row.
   * @throws {@link AuthException} See {@link TenantAdminActions.createTenant}.
   */
  createTenant(input: CreateTenantInput, actor: AdminActorInput): Promise<AuthTenant> {
    return this.actions.createTenant(input, actor)
  }

  /**
   * Changes the display name, host label, domains or metadata of a tenant.
   *
   * @param tenantId - The tenant.
   * @param expectedVersion - The version the caller read.
   * @param patch - The fields to replace.
   * @param actor - A platform administrator or a system caller.
   * @returns The stored row.
   * @throws {@link AuthException} See {@link TenantAdminActions.updateTenant}.
   */
  updateTenant(
    tenantId: string,
    expectedVersion: number,
    patch: UpdateTenantInput,
    actor: AdminActorInput
  ): Promise<AuthTenant> {
    return this.actions.updateTenant(tenantId, expectedVersion, patch, actor)
  }

  /**
   * Suspends an active tenant. Suspending a suspended tenant answers with its row and records nothing.
   *
   * @param input - `{ tenantId, reason? }`.
   * @param actor - A platform administrator or a system caller.
   * @returns The stored row.
   * @throws {@link AuthException} See {@link TenantStatusActions.suspendTenant}.
   */
  suspendTenant(input: SuspendTenantInput, actor: AdminActorInput): Promise<AuthTenant> {
    return this.statuses.suspendTenant(input, actor)
  }

  /**
   * Resumes a suspended tenant.
   *
   * @param input - `{ tenantId }`.
   * @param actor - A platform administrator or a system caller.
   * @returns The stored row.
   * @throws {@link AuthException} See {@link TenantStatusActions.resumeTenant}.
   */
  resumeTenant(input: TenantIdInput, actor: AdminActorInput): Promise<AuthTenant> {
    return this.statuses.resumeTenant(input, actor)
  }

  /**
   * Schedules the deletion of a tenant for a later instant.
   *
   * @param input - `{ tenantId, deleteAfter, reason? }`.
   * @param actor - A platform administrator or a system caller.
   * @returns The stored row.
   * @throws {@link AuthException} See {@link TenantStatusActions.scheduleTenantDeletion}.
   */
  scheduleTenantDeletion(
    input: ScheduleTenantDeletionInput,
    actor: AdminActorInput
  ): Promise<AuthTenant> {
    return this.statuses.scheduleTenantDeletion(input, actor)
  }

  /**
   * Cancels a scheduled deletion that is not yet due.
   *
   * @param input - `{ tenantId }`.
   * @param actor - A platform administrator or a system caller.
   * @returns The stored row.
   * @throws {@link AuthException} See {@link TenantStatusActions.cancelTenantDeletion}.
   */
  cancelTenantDeletion(input: TenantIdInput, actor: AdminActorInput): Promise<AuthTenant> {
    return this.statuses.cancelTenantDeletion(input, actor)
  }
}
