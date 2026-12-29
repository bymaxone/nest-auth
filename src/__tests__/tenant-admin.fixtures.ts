/**
 * @fileoverview Shared arrangement of the tenant write specs: the actors, a harness over the in-memory
 * registry that records audit events, registry calls and cache writes in one list, and a tenant row.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type {
  AdminAuditEvent,
  AuthTenant,
  IAuthHooks,
  ITenantRegistry,
  TenantGateService
} from '@bymax-one/nest-auth'

import { AdminAuditRunner } from '../admin/admin-audit-runner'
import { TenantAdminActions } from '../admin/tenant-admin.actions'
import type { CreateTenantInput } from '../admin/tenant-admin.actions'
import { TenantAdminService } from '../admin/tenant-admin.service'
import { TenantStatusActions } from '../admin/tenant-status.actions'
import { stubOf } from '../server/__tests__/stub-of'
import type { ResolvedOptions } from '../server/config/resolved-options'
import { createInMemoryTenantRegistry } from '../testing/in-memory-tenant-registry'

/** An actor on the platform plane with the `SUPER` role. */
export const PLATFORM = { plane: 'platform', userId: 'staff-1', role: 'SUPER' } as const
/** A system actor named `bootstrap`. */
export const SYSTEM = { system: true, name: 'bootstrap' } as const
/** A dashboard owner of the tenant `acme-id`, which is not a platform actor. */
export const OWNER_OF_ACME = {
  plane: 'dashboard',
  userId: 'u1',
  role: 'owner',
  tenantId: 'acme-id'
} as const

/** A valid create input with an id, a display name and a host label. */
export const NEW_TENANT: CreateTenantInput = {
  id: 'acme-id',
  displayName: 'Acme',
  hostLabel: 'acme'
}

/** Options that shape the registry, the audit hook and the cache of a `harness`. */
export interface Setup {
  /** `none` leaves `onAdminAction` unset; `throws` makes it reject; `ok` records. */
  hook?: 'ok' | 'none' | 'throws'
  registry?: ITenantRegistry | null
  /** Makes `gate.remember` reject. */
  cacheFails?: boolean
  baseDomain?: string | null
  reservedLabels?: string[]
}

/** What `harness` returns: the service under test and the records of what happened around it. */
export interface Harness {
  readonly service: TenantAdminService
  readonly registry: ITenantRegistry
  /** Everything that happened, in order: `event:<outcome>`, `registry:<method>`, `cache:<id>`. */
  readonly order: string[]
  readonly events: AdminAuditEvent[]
  /** Flip `fails` to make the next cache writes reject. */
  readonly cache: { fails: boolean }
  /** The `created` argument of each `gate.remember`, in order: true only for a create. */
  readonly remembered: boolean[]
}

/** Wraps a registry so each write and the id read is appended to `order`; `null` stays `null`. */
function recordingRegistry(base: ITenantRegistry | null, order: string[]): ITenantRegistry | null {
  if (base === null) return null
  const { create, update } = base
  return {
    findById: (id) => (order.push('registry:findById'), base.findById(id)),
    findByHostLabel: (l) => base.findByHostLabel(l),
    findByDomain: (d) => base.findByDomain(d),
    ...(create === undefined
      ? {}
      : { create: (row) => (order.push('registry:create'), create.call(base, row)) }),
    ...(update === undefined
      ? {}
      : {
          update: (id, v, patch) => (order.push('registry:update'), update.call(base, id, v, patch))
        })
  }
}

/** The audit hook of a setup: absent, rejecting, or recording each outcome into `order` and `events`. */
function recordingHooks(setup: Setup, order: string[], events: AdminAuditEvent[]): IAuthHooks {
  if (setup.hook === 'none') return {}
  return {
    onAdminAction: (event: AdminAuditEvent): Promise<void> => {
      order.push(`event:${event.outcome}`)
      events.push(event)
      return setup.hook === 'throws' ? Promise.reject(new Error('audit down')) : Promise.resolve()
    }
  }
}

/** A gate whose `remember` appends `cache:<id>` to `order` and rejects while `cache.fails` is set. */
function recordingGate(
  setup: Setup,
  order: string[],
  cache: { fails: boolean },
  remembered: boolean[]
): TenantGateService {
  return stubOf<TenantGateService>({
    baseDomain: setup.baseDomain ?? null,
    remember: jest.fn((row: AuthTenant, created: boolean) => {
      order.push(`cache:${row.id}`)
      remembered.push(created)
      return cache.fails
        ? Promise.reject(new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE))
        : Promise.resolve()
    })
  })
}

/** A service over the in-memory registry, recording audit events, registry calls and cache writes in one list. */
export function harness(setup: Setup = {}): Harness {
  const order: string[] = []
  const events: AdminAuditEvent[] = []
  const { registry: memory } = createInMemoryTenantRegistry()
  const base = setup.registry === undefined ? memory : setup.registry
  const registry = recordingRegistry(base, order)
  const cache = { fails: setup.cacheFails === true }
  const options: Pick<ResolvedOptions, 'tenants'> = {
    tenants: {
      mode: 'observe',
      reservedLabels: setup.reservedLabels ?? ['www'],
      cacheTtlSeconds: 30,
      minDeletionDelayDays: 0
    }
  }
  const audit = new AdminAuditRunner(recordingHooks(setup, order, events))
  const remembered: boolean[] = []
  const gate = recordingGate(setup, order, cache, remembered)
  const actions = new TenantAdminActions(options, audit, gate, registry)
  const statuses = new TenantStatusActions(options, audit, gate, registry)
  return {
    service: new TenantAdminService(options, registry, actions, statuses),
    registry: base ?? memory,
    order,
    events,
    cache,
    remembered
  }
}

/** Returns the whole response body of an `AuthException`, not only its code. */
export function code(error: unknown): unknown {
  return (error as AuthException).getResponse()
}

/** Awaits a promise that must reject and returns the rejection, throwing when it resolves; the error is cast, not checked, to be an `AuthException`. */
export async function failure(promise: Promise<unknown>): Promise<AuthException> {
  try {
    await promise
  } catch (error) {
    return error as AuthException
  }
  throw new Error('expected the call to fail')
}

/** The shape of an `AuthException` rejection with the given error code, for `toMatchObject`. */
export const rejected = (code: string): { response: { error: { code: string } } } => ({
  response: { error: { code } }
})

/** An active tenant row with no host label or domains, at version 2. */
export function tenantRow(id: string): AuthTenant {
  return {
    id,
    hostLabel: null,
    domains: [],
    displayName: id,
    status: 'active',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    suspendedAt: null,
    deletionScheduledFor: null,
    metadata: {},
    version: 2
  }
}
