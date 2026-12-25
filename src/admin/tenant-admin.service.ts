/**
 * The administrative surface of the tenant registry: which tenants exist and in what state.
 *
 * Layer: service.
 *
 * Reads only, every one of them but `describeConfig()` taking the caller as an argument and refusing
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
import { readTenant, readTenantCounts, readTenantPage } from './tenant-admin-rows'

/** Only a platform administrator or a named system caller reaches this surface. */
const SCOPE = { platformOnly: true, system: true } as const

type Method = 'list' | 'countByStatus'

/** What the tenant administration can do in this deployment. */
export interface TenantAdminConfig {
  /** Whether a registry is bound. */
  isRegistryConfigured: boolean
  /** Whether the registry implements `list`. */
  canList: boolean
  /** Whether the registry implements `countByStatus`. */
  canCount: boolean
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
    private readonly registry?: ITenantRegistry
  ) {}

  /**
   * Reports what this deployment can do with tenants.
   *
   * @returns Whether a registry is bound, which optional methods it implements, the page bounds and
   *   the mode. It carries no secret.
   */
  describeConfig(): TenantAdminConfig {
    return {
      isRegistryConfigured: this.registry !== undefined,
      canList: typeof this.registry?.list === 'function',
      canCount: typeof this.registry?.countByStatus === 'function',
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
   */
  async listTenants(
    params: TenantListInput | undefined,
    actor: AdminActorInput
  ): Promise<TenantPage> {
    assertActor(actor, SCOPE)
    const list = this.requireMethod('list', (registry) => registry.list)
    const page = readPageInput(params)
    return readTenantPage(await this.ask(() => list(page)), page.limit)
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
    const registry = this.requireRegistry()
    const id = readTenantId(input)
    const row = await this.ask(() => registry.findById(id))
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
    const count = this.requireMethod('countByStatus', (registry) => registry.countByStatus)
    return readTenantCounts(await this.ask(() => count()))
  }

  private requireRegistry(): ITenantRegistry {
    if (this.registry === undefined) {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED, { missing: ['registry'] })
    }
    return this.registry
  }

  private requireMethod<F extends (...args: never[]) => unknown>(
    name: Method,
    pick: (registry: ITenantRegistry) => F | undefined
  ): F {
    const registry = this.requireRegistry()
    const method = pick(registry)
    if (typeof method !== 'function') {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED, { missing: [name] })
    }
    return method.bind(registry) as F
  }

  /** Runs one registry read; the host's failure is never echoed to the caller. */
  private async ask<T>(read: () => Promise<T>): Promise<T> {
    try {
      return await read()
    } catch (error) {
      throw new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE, undefined, {
        cause: error
      })
    }
  }
}
