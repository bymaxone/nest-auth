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
import type { AdminAuditRecord } from './admin-audit-runner'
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
    const record = await this.begin('auth.tenant.created', caller, wanted.id, {
      hasHostLabel: wanted.hostLabel !== null,
      domains: wanted.domains.length
    })
    const { answer } = await this.attempt(record, () => create(row))
    return this.conclude(record, answer, { id: wanted.id, version: 1, status: 'active' })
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
    const record = await this.begin('auth.tenant.updated', caller, id, {
      expectedVersion: version,
      fields: Object.keys(changes).sort().join(',')
    })
    const { answer } = await this.attempt(
      record,
      () => update(id, version, changes),
      (a) =>
        a === 'not_found'
          ? new AuthException(AUTH_ERROR_CODES.TENANT_NOT_FOUND)
          : a === 'stale'
            ? this.conflict('version')
            : null
    )
    return this.conclude(record, answer, { id, version: version + 1 })
  }

  private context(): TenantWriteContext {
    return {
      reservedLabels: this.options.tenants.reservedLabels,
      baseDomain: this.gate?.baseDomain ?? null
    }
  }

  private begin(
    action: string,
    actor: AdminAuditActor,
    id: string,
    details: Record<string, string | number | boolean | null>
  ): Promise<AdminAuditRecord> {
    return this.audit.open({ action, actor, target: { type: 'tenant', id }, details })
  }

  /**
   * Runs one registry write: a collision is the caller's `auth.tenant_conflict`, anything else the host's outage.
   * A collision closes the record `failed`: the registry refused the write. Any other rejection closes it
   * `failed` with `outcomeUnknown: true`, because the registry may have stored the row before it failed.
   */
  private async write<T>(call: () => Promise<T>, record: AdminAuditRecord): Promise<{ answer: T }> {
    try {
      // Boxed: returning the host's object from an async function would read its `then` once more.
      return { answer: await call() }
    } catch (error) {
      if (isTenantConflict(error)) {
        await record.close('failed')
        throw this.conflict(error.field)
      }
      await record.close('failed', { outcomeUnknown: true })
      throw new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE, undefined, {
        cause: error
      })
    }
  }

  private conflict(field: string): AuthException {
    return new AuthException(AUTH_ERROR_CODES.TENANT_CONFLICT, { field })
  }

  /**
   * Runs one registry write and closes the record `failed` when it throws or when `refuse` names a refusal
   * for what it resolved; the registry stored nothing then, as far as the port says.
   */
  private async attempt(
    record: AdminAuditRecord,
    call: () => Promise<unknown>,
    refuse?: (answer: unknown) => AuthException | null
  ): Promise<{ answer: unknown }> {
    const { answer } = await this.write(call, record)
    const refusal = refuse?.(answer) ?? null
    if (refusal === null) return { answer }
    await record.close('failed')
    throw refusal
  }

  /**
   * Checks the row the registry answered against what the port promises, overwrites the cache and closes
   * the record. A wrong or malformed answer closes `failed` with `registryAnswered: true`, because the library
   * cannot tell what is stored, and leaves the cache alone. A correct row whose cache overwrite fails closes
   * `succeeded` with `cacheUpdated: false`, and the caller still gets the fault.
   */
  private async conclude(
    record: AdminAuditRecord,
    answer: unknown,
    expected: { id: string; version: number; status?: 'active' }
  ): Promise<AuthTenant> {
    let row: AuthTenant
    try {
      row = this.promised(answer, expected)
    } catch (error) {
      await record.close('failed', { registryAnswered: true })
      throw error
    }
    try {
      await this.gate?.remember(row)
    } catch (error) {
      await record.close('succeeded', { cacheUpdated: false })
      throw error
    }
    await record.close('succeeded')
    return row
  }

  /** The row the registry answered, copied; one the port does not promise is the host's fault. */
  private promised(
    answer: unknown,
    expected: { id: string; version: number; status?: 'active' }
  ): AuthTenant {
    const row = readTenant(answer)
    const wrong =
      row.id !== expected.id ||
      row.version !== expected.version ||
      (expected.status !== undefined && row.status !== expected.status)
    if (wrong) throw new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE)
    return row
  }
}
