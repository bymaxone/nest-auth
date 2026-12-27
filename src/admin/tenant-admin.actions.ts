/**
 * @fileoverview The tenant writes: create a tenant and change what is not its status.
 *
 * Each write follows one order. The input and the caller are checked with no I/O; the registry method
 * must exist; `requested` is recorded before anything is written; the registry writes; the cached entries
 * of the tenant are overwritten; and only then is `succeeded` recorded. A failure after the registry has
 * written is reported to the caller and the write stands. A repeated `createTenant` then answers a
 * collision on `id`; an `updateTenant` with the version the registry now holds rewrites the cache.
 *
 * @layer Admin
 */

import { Inject, Injectable, Optional } from '@nestjs/common'

import {
  AUTH_ERROR_CODES,
  AuthException,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_TENANT_REGISTRY,
  TenantGateService,
  isTenantConflict
} from '@bymax-one/nest-auth'
import type {
  AdminAuditActor,
  AuthTenant,
  ITenantRegistry,
  NewAuthTenant,
  ResolvedOptions,
  TenantPatch
} from '@bymax-one/nest-auth'

import { assertActor } from './admin-actor'
import type { AdminActorInput } from './admin-actor'
import { AdminAuditRunner } from './admin-audit-runner'
import { requireMethod } from './tenant-admin-port'
import { readTenant } from './tenant-admin-rows'
import {
  readExpectedVersion,
  readNewTenant,
  readNewTenantId,
  readTenantUpdate
} from './tenant-admin-write-input'
import type { TenantWriteContext } from './tenant-admin-write-input'

/** Only a platform administrator or a named system caller reaches this surface. */
const SCOPE = { platformOnly: true, system: true } as const

/** What a caller passes to create a tenant. */
export interface CreateTenantInput {
  /** The id the host's resolver decides for this tenant, 1 to 128 characters, not starting with `~`. */
  id: string
  /** The name an operator sees, 1 to 128 characters after trimming. */
  displayName: string
  /** The subdomain label, 3 to 63 characters; absent for a tenant reached only through custom domains. */
  hostLabel?: string | null
  /** Custom domains, at most 10, lower case. */
  domains?: readonly string[]
  /** At most 20 string entries, key up to 64 characters, value up to 512. */
  metadata?: Readonly<Record<string, string>>
}

/** What a caller passes to change a tenant: the fields to replace. Status moves only through its own methods. */
export type UpdateTenantInput = Pick<
  TenantPatch,
  'displayName' | 'hostLabel' | 'domains' | 'metadata'
>

/** The writes on the tenant registry. */
@Injectable()
export class TenantAdminActions {
  constructor(
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: Pick<ResolvedOptions, 'tenants'>,
    @Inject(AdminAuditRunner) private readonly audit: AdminAuditRunner,
    @Optional() @Inject(TenantGateService) private readonly gate?: TenantGateService,
    @Optional()
    @Inject(BYMAX_AUTH_TENANT_REGISTRY)
    private readonly registry?: ITenantRegistry | null
  ) {}

  /**
   * Whether the bound registry can create a tenant.
   *
   * @returns `true` when `create` is implemented.
   */
  canCreate(): boolean {
    return typeof this.registry?.create === 'function'
  }

  /**
   * Whether the bound registry can update a tenant.
   *
   * @returns `true` when `update` is implemented.
   */
  canUpdate(): boolean {
    return typeof this.registry?.update === 'function'
  }

  /**
   * Creates a tenant in the `active` status.
   *
   * @param input - The tenant.
   * @param actor - A platform administrator or a system caller.
   * @returns The stored row, with `version` 1.
   * @throws {@link AuthException} `auth.forbidden`, `auth.validation`, `auth.feature_not_configured`
   *   without a registry that has `create`, `auth.audit_unavailable`, `auth.audit_failed`,
   *   `auth.tenant_conflict` naming the field that is taken, and `auth.tenant_registry_unavailable`
   *   when the registry or its cache fails; after that last failure the tenant may exist.
   */
  async createTenant(input: CreateTenantInput, actor: AdminActorInput): Promise<AuthTenant> {
    const caller = assertActor(actor, SCOPE)
    const wanted = readNewTenant(input, this.context())
    const create = requireMethod(this.registry, 'create', (registry) => registry.create)
    const row: NewAuthTenant = {
      ...wanted,
      status: 'active',
      createdAt: new Date(),
      suspendedAt: null,
      deletionScheduledFor: null
    }
    return this.audited(
      'auth.tenant.created',
      caller,
      wanted.id,
      { hasHostLabel: wanted.hostLabel !== null, domains: wanted.domains.length },
      async () => {
        const stored = this.sameTenant(wanted.id, await this.write(() => create(row)))
        await this.overwrite(stored, true)
        return stored
      }
    )
  }

  /**
   * Changes the display name, host label, domains or metadata of a tenant.
   *
   * @param tenantId - The tenant.
   * @param expectedVersion - The version the caller read.
   * @param patch - The fields to replace; at least one. `status`, `id` and anything else is refused.
   * @param actor - A platform administrator or a system caller.
   * @returns The stored row.
   * @throws {@link AuthException} as {@link TenantAdminActions.createTenant}, `auth.tenant_not_found`,
   *   and `auth.tenant_conflict` with `details.field` `'version'` when the row has moved on.
   */
  async updateTenant(
    tenantId: string,
    expectedVersion: number,
    patch: UpdateTenantInput,
    actor: AdminActorInput
  ): Promise<AuthTenant> {
    const caller = assertActor(actor, SCOPE)
    const id = readNewTenantId(tenantId)
    const version = readExpectedVersion(expectedVersion)
    const changes = readTenantUpdate(patch, this.context())
    const update = requireMethod(this.registry, 'update', (registry) => registry.update)
    return this.audited(
      'auth.tenant.updated',
      caller,
      id,
      { expectedVersion: version, fields: Object.keys(changes).sort().join(',') },
      async () => {
        const answer = await this.write(() => update(id, version, changes))
        if (answer === 'not_found') throw new AuthException(AUTH_ERROR_CODES.TENANT_NOT_FOUND)
        if (answer === 'stale') throw this.conflict('version')
        const stored = this.sameTenant(id, answer)
        await this.overwrite(stored)
        return stored
      }
    )
  }

  private context(): TenantWriteContext {
    return {
      reservedLabels: this.options.tenants.reservedLabels,
      baseDomain: this.gate?.baseDomain ?? null
    }
  }

  private audited<T>(
    action: string,
    actor: AdminAuditActor,
    id: string,
    details: Record<string, string | number | boolean | null>,
    run: () => Promise<T>
  ): Promise<T> {
    return this.audit.run({ action, actor, target: { type: 'tenant', id }, details }, run)
  }

  /** Runs one registry write: a collision is the caller's `auth.tenant_conflict`, anything else the host's outage. */
  private async write<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call()
    } catch (error) {
      if (isTenantConflict(error)) throw this.conflict(error.field)
      throw new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE, undefined, {
        cause: error
      })
    }
  }

  private conflict(field: string): AuthException {
    return new AuthException(AUTH_ERROR_CODES.TENANT_CONFLICT, { field })
  }

  /** The row the registry answered, copied; one that is not the tenant asked for is the host's fault. */
  private sameTenant(id: string, answer: unknown): AuthTenant {
    const row = readTenant(answer)
    if (row.id !== id) throw new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE)
    return row
  }

  private async overwrite(row: AuthTenant, created = false): Promise<void> {
    await this.gate?.remember(row, created)
  }
}
