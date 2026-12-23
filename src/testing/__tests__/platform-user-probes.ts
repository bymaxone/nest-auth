/**
 * @fileoverview Perturbs one answer of a correct platform user store, so a spec can pin the exact
 * failure message of a kit assertion. A perturbation is the position of the repository call to alter
 * and a kind string, both plain data. Spec-only.
 *
 * @layer Testing
 */

import type { IPlatformUserRepository } from '../../server/interfaces/platform-user-repository.interface'
import type { PlatformUserPortAdapter } from '../platform-user-conformance.types'
import { applyKind, type Perturbation, type RecordedCall } from './message-probes'

/** What a wrapped repository does with the answer of each call. */
type Decide = (index: number, method: string, result: unknown) => unknown

/** A function whose answer goes through `decide`, numbered across the repository and the seed. */
function answering<F extends (...args: never[]) => Promise<unknown>>(
  name: string,
  member: F,
  owner: object,
  count: () => number,
  decide: Decide
): F {
  const wrapped = async (...args: unknown[]): Promise<unknown> => {
    const index = count()
    const result = await (member as unknown as (...a: unknown[]) => Promise<unknown>).apply(
      owner,
      args
    )
    return decide(index, name, result)
  }
  return wrapped as unknown as F
}

/** An adapter whose repository and seed answer through `decide`, numbered in call order. */
function wrapAdapter(adapter: PlatformUserPortAdapter, decide: Decide): PlatformUserPortAdapter {
  let calls = 0
  const count = (): number => calls++
  const repository: Record<string, unknown> = {}
  for (const [name, member] of Object.entries(adapter.repository)) {
    repository[name] =
      typeof member === 'function'
        ? answering(name, member as () => Promise<unknown>, adapter.repository, count, decide)
        : member
  }
  return {
    ...adapter,
    repository: repository as unknown as IPlatformUserRepository,
    seed: answering('seed', adapter.seed, adapter, count, decide)
  }
}

/** An adapter that records every answer its repository gives, in call order. */
export function recording(
  adapter: PlatformUserPortAdapter,
  into: RecordedCall[]
): PlatformUserPortAdapter {
  return wrapAdapter(adapter, (index, method, result) => {
    into[index] = { method, result }
    return result
  })
}

/** An adapter that alters the one answer a perturbation names. */
export function perturbed(
  adapter: PlatformUserPortAdapter,
  p: Perturbation
): PlatformUserPortAdapter {
  return wrapAdapter(adapter, (index, _method, result) =>
    index === p.call ? applyKind(result, p.kind) : result
  )
}
