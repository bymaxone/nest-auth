/**
 * @fileoverview The rig of the status-write specs: a registry that can move under a write, an audit hook
 * and a cache that record what reaches them.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type {
  AdminAuditEvent,
  AuthTenant,
  IAuthHooks,
  ITenantRegistry,
  TenantUpdateFailure,
  TenantGateService
} from '@bymax-one/nest-auth'

import { AdminAuditRunner } from '../admin/admin-audit-runner'
import { TenantStatusActions } from '../admin/tenant-status.actions'
import { stubOf } from '../server/__tests__/stub-of'
import type { ResolvedOptions } from '../server/config/resolved-options'
import { createInMemoryTenantRegistry } from '../testing/in-memory-tenant-registry'

/** The platform caller every write in these specs is made by. */
export const PLATFORM = { plane: 'platform', userId: 'staff-1', role: 'SUPER' } as const
/** One day in milliseconds. */
export const DAY = 86_400_000
/** The instant `days` days from now. */
export const LATER = (days: number): Date => new Date(Date.now() + days * DAY)

/** What a case changes in the rig: the hook, the cache, the registry and the clock hooks. */
export interface Setup {
  hook?: 'ok' | 'none' | 'throws'
  cacheFails?: boolean
  forgetFails?: boolean
  moved?: number // how many updates meet a row that moved on before they land
  minDays?: number
  noUpdate?: boolean
  noRegistry?: boolean
  vanishes?: boolean // the row is deleted between the read and the write
  answer?: (stored: AuthTenant) => unknown
  readAnswer?: (held: AuthTenant | null) => unknown
  duringRequested?: () => void // runs while the audit hook answers `requested`
  duringForget?: () => void // runs while the report record is forgotten
}

/** The actions under test and the records of what reached the registry, the hook and the cache. */
export interface Harness {
  readonly remembered: Array<[AuthTenant, boolean]>
  readonly actions: TenantStatusActions
  readonly registry: ITenantRegistry
  readonly order: string[]
  readonly events: AdminAuditEvent[]
  readonly cache: { fails: boolean }
  readonly forgotten: Date[]
}

async function seed(
  registry: Required<ITenantRegistry>,
  patch: Partial<AuthTenant> = {}
): Promise<AuthTenant> {
  const created = await registry.create({
    id: 'acme-id',
    displayName: 'Acme',
    hostLabel: 'acme',
    domains: [],
    metadata: {},
    status: 'active',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    suspendedAt: null,
    deletionScheduledFor: null
  })
  if (Object.keys(patch).length === 0) return created
  const moved = await registry.update('acme-id', created.version, patch)
  if (typeof moved === 'string') throw new Error('seed failed')
  return moved
}

/** A registry that, for the first `moved` updates, lets another writer land first. */
function movingRegistry(
  base: Required<ITenantRegistry>,
  setup: Setup,
  order: string[]
): ITenantRegistry {
  let left = setup.moved ?? 0
  const registry: ITenantRegistry = {
    findById: async (id) => {
      order.push('registry:findById')
      const held = await base.findById(id)
      return setup.readAnswer === undefined ? held : (setup.readAnswer(held) as AuthTenant | null)
    },
    findByHostLabel: (l) => base.findByHostLabel(l),
    findByDomain: (d) => base.findByDomain(d)
  }
  if (setup.noUpdate !== true) {
    registry.update = async (id, version, patch): Promise<AuthTenant | TenantUpdateFailure> => {
      order.push('registry:update')
      if (setup.vanishes === true) return 'not_found'
      if (left > 0) {
        left -= 1
        const row = await base.findById(id)
        if (row !== null) await base.update(id, row.version, { displayName: `moved ${left}` })
      }
      const stored = await base.update(id, version, patch)
      return setup.answer === undefined || typeof stored === 'string'
        ? stored
        : (setup.answer(stored) as AuthTenant)
    }
  }
  return registry
}

function hooksOf(setup: Setup, order: string[], events: AdminAuditEvent[]): IAuthHooks {
  if (setup.hook === 'none') return {}
  return {
    onAdminAction: (event: AdminAuditEvent): Promise<void> => {
      order.push(`event:${event.outcome}`)
      events.push(event)
      if (event.outcome === 'requested') setup.duringRequested?.()
      return setup.hook === 'throws' ? Promise.reject(new Error('audit down')) : Promise.resolve()
    }
  }
}

/**
 * Builds the actions over an in-memory registry that holds one tenant, `acme-id`.
 *
 * @param setup - What the case changes in the rig.
 * @param patch - Fields of the seeded row, or `null` for a registry with no tenant.
 * @returns The actions and what the rig records.
 */
export async function harness(
  setup: Setup = {},
  patch: Partial<AuthTenant> | null = {}
): Promise<Harness> {
  const order: string[] = []
  const events: AdminAuditEvent[] = []
  const forgotten: Date[] = []
  const remembered: Array<[AuthTenant, boolean]> = []
  const { registry: base } = createInMemoryTenantRegistry()
  if (patch !== null) await seed(base, patch)
  const registry = setup.noRegistry === true ? null : movingRegistry(base, setup, order)
  const cache = { fails: setup.cacheFails === true }
  const gate = stubOf<TenantGateService>({
    baseDomain: null,
    remember: jest.fn((row: AuthTenant, created: boolean) => {
      remembered.push([row, created])
      order.push(`cache:${row.status}`)
      return cache.fails
        ? Promise.reject(new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE))
        : Promise.resolve()
    }),
    forgetDeletionDue: jest.fn((_id: string, at: Date) => {
      order.push('forget')
      forgotten.push(at)
      setup.duringForget?.()
      return setup.forgetFails === true
        ? Promise.reject(new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE))
        : Promise.resolve()
    })
  })
  const options: Pick<ResolvedOptions, 'tenants'> = {
    tenants: {
      mode: 'observe',
      reservedLabels: [],
      cacheTtlSeconds: 30,
      minDeletionDelayDays: setup.minDays ?? 0
    }
  }
  const actions = new TenantStatusActions(
    options,
    new AdminAuditRunner(hooksOf(setup, order, events)),
    gate,
    registry
  )
  return { actions, registry: base, order, events, cache, forgotten, remembered }
}

/** The shape of an `AuthException` body with `code` and, when given, `details`. */
export const rejected = (code: string, details?: object): object => ({
  response: { error: { code, ...(details === undefined ? {} : { details }) } }
})

/** The input of a write that names only the tenant. */
export const ID = { tenantId: 'acme-id' }

/** The four status writes. */
export type Method =
  'suspendTenant' | 'resumeTenant' | 'scheduleTenantDeletion' | 'cancelTenantDeletion'

/** Calls a write with an input the types forbid. */
export function loose(h: Harness, method: Method, input: unknown): Promise<AuthTenant> {
  return Reflect.apply(h.actions[method], h.actions, [input, PLATFORM]) as Promise<AuthTenant>
}
/** An instant for a row that was suspended before the case began. */
export const SUSPENDED_AT = new Date('2026-02-01T00:00:00Z')

/** A value whose `then` throws, as a host's broken thenable does. */
export const poisoned = {
  get then(): never {
    throw new Error('host secret')
  }
}
