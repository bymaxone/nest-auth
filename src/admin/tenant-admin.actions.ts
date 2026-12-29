/**
 * @fileoverview The tenant writes: create a tenant and change what is not its status.
 *
 * Each write follows one order. The input and the caller are checked with no I/O; the registry method
 * must exist; `requested` is recorded before anything is written; the registry writes; the cached entries
 * of the tenant are overwritten; and only then is `succeeded` recorded. A failure after the registry has
 * written is reported to the caller and the write stands: when the registry answered the row the port
 * promises and only the cache overwrite failed, the trail still says `succeeded`, with `cacheUpdated: false`.
 * An answer that is not that row (another tenant, a version the port does not promise, a malformed row) is
 * recorded `failed` with `registryAnswered: true`, the cache is not touched, and the library cannot tell what
 * is stored. A repeated `createTenant` then answers a collision on `id`; an `updateTenant` with the version
 * the registry now holds rewrites the cache.
 *
 * @layer Admin
 */

import { Inject, Injectable, Optional } from '@nestjs/common'

import {
  AUTH_ERROR_CODES,
  AuthException,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_TENANT_REGISTRY,
  TenantGateService
} from '@bymax-one/nest-auth'
import type {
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
import {
  readExpectedVersion,
  readNewTenant,
  readNewTenantId,
  readTenantUpdate
} from './tenant-admin-write-input'
import type { TenantWriteContext } from './tenant-admin-write-input'
import {
  concludeWrite,
  openWrite,
  refuseAnswer,
  registryWrite,
  tenantConflict
} from './tenant-admin-write-support'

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
   *   when the registry or its cache fails or answers a row the port does not promise, and
   *   `auth.internal` for a malformed row; after either of those the tenant may exist.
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
    const record = await openWrite(this.audit, 'auth.tenant.created', caller, wanted.id, {
      hasHostLabel: wanted.hostLabel !== null,
      domains: wanted.domains.length
    })
    const { answer } = await registryWrite(() => create(row), record)
    return concludeWrite(
      this.gate,
      record,
      answer,
      { id: wanted.id, version: 1, status: 'active' },
      true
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
    const record = await openWrite(this.audit, 'auth.tenant.updated', caller, id, {
      expectedVersion: version,
      fields: Object.keys(changes).sort().join(',')
    })
    const { answer } = await registryWrite(() => update(id, version, changes), record)
    await refuseAnswer(record, answer, (a) =>
      a === 'not_found'
        ? new AuthException(AUTH_ERROR_CODES.TENANT_NOT_FOUND)
        : a === 'stale'
          ? tenantConflict('version')
          : null
    )
    return concludeWrite(this.gate, record, answer, { id, version: version + 1 })
  }

  private context(): TenantWriteContext {
    return {
      reservedLabels: this.options.tenants.reservedLabels,
      baseDomain: this.gate?.baseDomain ?? null
    }
  }
}
