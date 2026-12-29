/**
 * @fileoverview The four writes that move a tenant between statuses: suspend, resume, schedule its
 * deletion and cancel that.
 *
 * Each follows one order. The input and the caller are checked with no I/O; the registry method must
 * exist; the row is read and the move decided on it, so a request that changes nothing answers with the
 * row and records no event and one the status forbids is refused before any event; `requested` is
 * recorded; the registry writes against the version it was read at; the cached entries are overwritten;
 * and only then is `succeeded` recorded. A write that finds the row has moved on re-reads it and decides
 * again, up to three attempts, under the one `requested`. A failure after the registry has written is
 * reported to the caller and the write stands; the same call repeated finds the status already wanted,
 * rewrites the cache and answers.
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
  ResolvedOptions,
  TenantPatch,
  TenantStatus
} from '@bymax-one/nest-auth'

import { assertActor } from './admin-actor'
import type { AdminActorInput } from './admin-actor'
import { AdminAuditRunner } from './admin-audit-runner'
import type { AdminAuditRecord } from './admin-audit-runner'
import { askRegistry, requireMethod, requireRegistry } from './tenant-admin-port'
import { readTenant } from './tenant-admin-rows'
import { readDeleteAfter, readStatusRequest } from './tenant-admin-status-input'
import {
  concludeWrite,
  openWrite,
  refuseAnswer,
  registryWrite,
  tenantConflict
} from './tenant-admin-write-support'

/** Only a platform administrator or a named system caller reaches this surface. */
const SCOPE = { platformOnly: true, system: true } as const

/** How many times a write that finds the row moved on is tried. */
const ATTEMPTS = 3

/** A patch that names the status the row must have afterwards. */
type StatusPatch = TenantPatch & { readonly status: TenantStatus }

/** What the status of a row asks for. */
type Decision = { readonly kind: 'noop' } | { readonly kind: 'patch'; readonly patch: StatusPatch }

/** Reads the row of a tenant from the registry the host bound. */
type Find = (id: string) => Promise<AuthTenant | null>

/** What one status write calls. */
interface Call {
  readonly id: string
  readonly find: Find
  readonly update: NonNullable<ITenantRegistry['update']>
  readonly move: Move
}

/** What a caller passes to suspend a tenant. */
export interface SuspendTenantInput {
  /** The tenant. */
  tenantId: string
  /** Why, at most 256 characters; kept in the audit event. */
  reason?: string
}

/** What a caller passes to resume a tenant or to cancel its deletion. */
export interface TenantIdInput {
  /** The tenant. */
  tenantId: string
}

/** What a caller passes to schedule the deletion of a tenant. */
export interface ScheduleTenantDeletionInput {
  /** The tenant. */
  tenantId: string
  /** When the deletion becomes due: at least `tenants.minDeletionDelayDays` days ahead. */
  deleteAfter: Date
  /** Why, at most 256 characters; kept in the audit event. */
  reason?: string
}

/** One status write. */
interface Move {
  readonly action: string
  readonly details: Record<string, string | number | boolean | null>
  /** Decides on a row; throws the refusal when its status forbids the move. */
  readonly decide: (row: AuthTenant, now: Date) => Decision
}

/** The decision that changes nothing. */
const NOOP: Decision = { kind: 'noop' }

/** Whether the deletion of a pending row is already due. */
function isDue(row: AuthTenant, now: Date): boolean {
  return row.deletionScheduledFor !== null && row.deletionScheduledFor.getTime() <= now.getTime()
}

/** The writes that move a tenant between statuses. */
@Injectable()
export class TenantStatusActions {
  constructor(
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: Pick<ResolvedOptions, 'tenants'>,
    @Inject(AdminAuditRunner) private readonly audit: AdminAuditRunner,
    @Optional() @Inject(TenantGateService) private readonly gate?: TenantGateService,
    @Optional()
    @Inject(BYMAX_AUTH_TENANT_REGISTRY)
    private readonly registry?: ITenantRegistry | null
  ) {}

  /**
   * Suspends an active tenant: its members are refused until it is resumed.
   *
   * @param input - `{ tenantId, reason? }`, a reason of at most 256 characters.
   * @param actor - A platform administrator or a system caller.
   * @returns The stored row; the row as it was when the tenant is already suspended.
   * @throws {@link AuthException} `auth.forbidden`, `auth.validation`, `auth.feature_not_configured`
   *   without a registry that has `update`, `auth.tenant_not_found`, `auth.tenant_conflict` with
   *   `details.field` `'status'` for a tenant pending deletion and `'version'` when the row keeps
   *   moving, `auth.audit_unavailable`, `auth.audit_failed`, `auth.tenant_registry_unavailable` (a
   *   call that rejects closes the audit record `failed` with `outcomeUnknown: true`, since the row may
   *   have been stored) and `auth.internal` (HTTP 500) when the registry answers a malformed row.
   */
  async suspendTenant(input: SuspendTenantInput, actor: AdminActorInput): Promise<AuthTenant> {
    const caller = assertActor(actor, SCOPE)
    const { id, reason } = readStatusRequest(input, ['reason'])
    return this.move(id, caller, {
      action: 'auth.tenant.suspended',
      details: { reason },
      decide: (row, now) => {
        if (row.status === 'suspended') return NOOP
        if (row.status === 'pending_deletion') throw tenantConflict('status')
        return { kind: 'patch', patch: { status: 'suspended', suspendedAt: now } }
      }
    })
  }

  /**
   * Resumes a suspended tenant. Resuming clears `suspendedAt`.
   *
   * @param input - `{ tenantId }`.
   * @param actor - A platform administrator or a system caller.
   * @returns The stored row; the row as it was when the tenant is already active.
   * @throws {@link AuthException} as {@link TenantStatusActions.suspendTenant}.
   */
  async resumeTenant(input: TenantIdInput, actor: AdminActorInput): Promise<AuthTenant> {
    const caller = assertActor(actor, SCOPE)
    const { id } = readStatusRequest(input, [])
    return this.move(id, caller, {
      action: 'auth.tenant.resumed',
      details: {},
      decide: (row) => {
        if (row.status === 'active') return NOOP
        if (row.status === 'pending_deletion') throw tenantConflict('status')
        return { kind: 'patch', patch: { status: 'active', suspendedAt: null } }
      }
    })
  }

  /**
   * Schedules the deletion of a tenant. The library deletes nothing: once the instant passes, the host's
   * `onAdminAction` hook receives `auth.tenant.deletion_due`, at least once, and the host purges. The
   * report comes from a lookup of the tenant, so a tenant nobody looks up is never reported, nor is any
   * while `tenants.mode` is `off`: a host that needs certainty lists the pending tenants itself.
   *
   * @param input - `{ tenantId, deleteAfter, reason? }`; `deleteAfter` a `Date` at least
   *   `tenants.minDeletionDelayDays` days ahead.
   * @param actor - A platform administrator or a system caller.
   * @returns The stored row; the row as it was when the same instant is already scheduled.
   * @throws {@link AuthException} as {@link TenantStatusActions.suspendTenant}; a deletion whose instant
   *   has passed is refused with `details.field` `'status'`.
   */
  async scheduleTenantDeletion(
    input: ScheduleTenantDeletionInput,
    actor: AdminActorInput
  ): Promise<AuthTenant> {
    const caller = assertActor(actor, SCOPE)
    const request = readStatusRequest(input, ['reason', 'deleteAfter'])
    const { id, reason } = request
    const deleteAfter = readDeleteAfter(
      request.deleteAfter,
      this.options.tenants.minDeletionDelayDays,
      new Date()
    )
    return this.move(id, caller, {
      action: 'auth.tenant.deletion_scheduled',
      details: { deleteAfter: deleteAfter.toISOString(), reason },
      decide: (row, now) => {
        if (row.status === 'pending_deletion') {
          if (isDue(row, now)) throw tenantConflict('status')
          if (row.deletionScheduledFor?.getTime() === deleteAfter.getTime()) return NOOP
        }
        return {
          kind: 'patch',
          patch: { status: 'pending_deletion', deletionScheduledFor: deleteAfter }
        }
      }
    })
  }

  /**
   * Cancels a scheduled deletion: a tenant that was suspended before it is scheduled goes back to
   * `suspended`, any other to `active`.
   *
   * @param input - `{ tenantId }`.
   * @param actor - A platform administrator or a system caller.
   * @returns The stored row; the row as it was when no deletion is scheduled.
   * @throws {@link AuthException} as {@link TenantStatusActions.suspendTenant}. A deletion whose instant
   *   has passed answers `auth.tenant_conflict` with `details.field` `'status'`. A record of the report
   *   that could not be removed answers `auth.tenant_registry_unavailable`, with nothing written.
   */
  async cancelTenantDeletion(input: TenantIdInput, actor: AdminActorInput): Promise<AuthTenant> {
    const caller = assertActor(actor, SCOPE)
    const { id } = readStatusRequest(input, [])
    return this.move(id, caller, {
      action: 'auth.tenant.deletion_cancelled',
      details: {},
      decide: (row, now) => {
        if (row.status !== 'pending_deletion') return NOOP
        if (isDue(row, now)) throw tenantConflict('status')
        return {
          kind: 'patch',
          patch: {
            status: row.suspendedAt === null ? 'active' : 'suspended',
            deletionScheduledFor: null
          }
        }
      }
    })
  }

  private async move(
    id: string,
    caller: ReturnType<typeof assertActor>,
    move: Move
  ): Promise<AuthTenant> {
    const update = requireMethod(this.registry, 'update', (registry) => registry.update)
    const find = this.finder()
    const first = await this.read(find, id)
    if (move.decide(first, new Date()).kind === 'noop') return this.settle(first)
    const record = await openWrite(this.audit, move.action, caller, id, move.details)
    return this.attempt(record, { id, find, update, move }, first)
  }

  /**
   * Writes against the version read; a write that finds the row moved on reads it again. Every attempt
   * decides on its row first, after the audit hook has had its wait, so an instant that passes in that
   * wait is seen. Every way out closes the record: the helpers close it for what the registry did, and a
   * step that runs before a write closes it `failed`, because nothing was written then.
   */
  private async attempt(
    record: AdminAuditRecord,
    call: Call,
    first: AuthTenant
  ): Promise<AuthTenant> {
    let row = first
    for (let attempt = 1; ; attempt += 1) {
      const held = row
      const decision = await this.beforeWrite(record, () => call.move.decide(held, new Date()))
      if (decision.kind === 'noop') return this.unchanged(record, row)
      const { patch } = decision
      const version = row.version
      const current = row
      if (current.status === 'pending_deletion' && patch.deletionScheduledFor === null) {
        await this.beforeWrite(record, () => this.forget(call.id, current))
        // The forget awaited Redis, so the instant may have passed in that wait: decide once more.
        await this.beforeWrite(record, () => call.move.decide(current, new Date()))
      }
      const { answer } = await registryWrite(() => call.update(call.id, version, patch), record)
      if (answer !== 'stale') {
        await refuseAnswer(record, answer, (a) =>
          a === 'not_found' ? new AuthException(AUTH_ERROR_CODES.TENANT_NOT_FOUND) : null
        )
        return concludeWrite(this.gate, record, answer, {
          id: call.id,
          version: version + 1,
          status: patch.status,
          ...(patch.suspendedAt === undefined ? {} : { suspendedAt: patch.suspendedAt }),
          ...(patch.deletionScheduledFor === undefined
            ? {}
            : { deletionScheduledFor: patch.deletionScheduledFor })
        })
      }
      if (attempt === ATTEMPTS) {
        await record.close('failed')
        throw tenantConflict('version')
      }
      row = await this.beforeWrite(record, () => this.read(call.find, call.id))
    }
  }

  /** Runs a step that precedes a registry write; its failure closes the record `failed`. */
  private async beforeWrite<T>(record: AdminAuditRecord, step: () => T | Promise<T>): Promise<T> {
    try {
      return await step()
    } catch (error) {
      await record.close('failed')
      throw error
    }
  }

  /**
   * A re-read found the row already as the move wants it: the cache is rewritten and the record closes
   * `succeeded` with `changed: false`, since this call wrote nothing.
   */
  private async unchanged(record: AdminAuditRecord, row: AuthTenant): Promise<AuthTenant> {
    try {
      await this.gate?.remember(row, false)
    } catch (error) {
      await record.close('succeeded', { changed: false, cacheUpdated: false })
      throw error
    }
    await record.close('succeeded', { changed: false })
    return row
  }

  private finder(): Find {
    const bound = requireRegistry(this.registry)
    return (id) => bound.findById(id)
  }

  /**
   * Reads the row of a tenant. The answer is boxed before it is read, copied through the row check and
   * must be the tenant asked for.
   */
  private async read(find: Find, id: string): Promise<AuthTenant> {
    const { answer } = await askRegistry(async () => ({ answer: await find(id) }))
    if (answer === null) throw new AuthException(AUTH_ERROR_CODES.TENANT_NOT_FOUND)
    const row = readTenant(answer)
    if (row.id !== id) throw new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE)
    return row
  }

  /** Removes the record that the instant of a deletion was reported, so a later schedule reports again. */
  private async forget(id: string, row: AuthTenant): Promise<void> {
    if (row.deletionScheduledFor !== null)
      await this.gate?.forgetDeletionDue(id, row.deletionScheduledFor)
  }

  private async settle(row: AuthTenant): Promise<AuthTenant> {
    await this.gate?.remember(row, false)
    return row
  }
}
