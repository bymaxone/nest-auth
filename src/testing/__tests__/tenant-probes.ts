/**
 * @fileoverview Perturbs one answer of a correct tenant registry, so a spec can pin the exact failure
 * message of a kit assertion. Spec-only.
 *
 * @layer Testing
 */

import { applyKind, type Perturbation, type RecordedCall } from './message-probes'
import { tenantConflict } from '../../shared/utils/tenant-conflict'
import type { ITenantRegistry } from '../../server/interfaces/tenant-registry.interface'
import type { TenantRegistryPortAdapter } from '../tenant-registry-conformance.types'

type Decide = (index: number, method: string, result: unknown) => unknown
/** What a registry call that rejected becomes: an answer, or a rejection (the same or another). */
type Reject = (index: number, method: string, error: unknown) => unknown

/** What the recording keeps for a call that rejected. */
export const REJECTED = { rejected: true }

/** An adapter whose registry methods answer through `decide`, numbered in call order. */
function wrapAdapter(
  adapter: TenantRegistryPortAdapter,
  decide: Decide,
  reject: Reject
): TenantRegistryPortAdapter {
  let calls = 0
  const { registry } = adapter
  const wrap =
    <A extends unknown[], R>(method: string, fn: (...a: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      const index = calls++
      try {
        return decide(index, method, await fn(...args)) as R
      } catch (error) {
        return reject(index, method, error) as R
      }
    }
  const wrapped: ITenantRegistry = {
    findById: wrap('findById', registry.findById),
    findByHostLabel: wrap('findByHostLabel', registry.findByHostLabel),
    findByDomain: wrap('findByDomain', registry.findByDomain),
    ...(registry.create === undefined ? {} : { create: wrap('create', registry.create) }),
    ...(registry.update === undefined ? {} : { update: wrap('update', registry.update) }),
    ...(registry.list === undefined ? {} : { list: wrap('list', registry.list) }),
    ...(registry.countByStatus === undefined
      ? {}
      : { countByStatus: wrap('countByStatus', registry.countByStatus) })
  }
  return { ...adapter, registry: wrapped }
}

/** An adapter that records every answer its registry gives, in call order, and every rejection. */
export function recordingTenants(
  adapter: TenantRegistryPortAdapter,
  into: RecordedCall[]
): TenantRegistryPortAdapter {
  return wrapAdapter(
    adapter,
    (index, method, result) => {
      into[index] = { method, result }
      return result
    },
    (index, method, error) => {
      into[index] = { method, result: REJECTED }
      throw error
    }
  )
}

/** The kinds that make sense for a call that rejected. */
export const REJECTION_KINDS: readonly string[] = [
  'reject:id',
  'reject:hostLabel',
  'reject:domain',
  'reject:text',
  'accept'
]

/** What a rejection becomes under a kind: the answer `null`, a plain error, or a conflict on a field. */
function rejectedAs(kind: string, error: unknown): unknown {
  if (kind === 'accept') return null
  if (kind === 'reject:text') throw new Error('perturbed')
  const field = kind.slice('reject:'.length)
  if (field === 'id' || field === 'hostLabel' || field === 'domain') throw tenantConflict(field)
  throw error
}

/** An adapter that alters the one answer, or the one rejection, a perturbation names. */
export function perturbedTenants(
  adapter: TenantRegistryPortAdapter,
  p: Perturbation
): TenantRegistryPortAdapter {
  return wrapAdapter(
    adapter,
    (index, _method, result) => (index === p.call ? applyKind(result, p.kind) : result),
    (index, _method, error) => {
      if (index === p.call) return rejectedAs(p.kind, error)
      throw error
    }
  )
}
