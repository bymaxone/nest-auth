/**
 * @fileoverview Perturbs one answer of a correct platform user store, so a spec can pin the exact
 * failure message of a kit assertion. A perturbation is the position of the repository call to alter
 * and a kind string, both plain data. Spec-only.
 *
 * @layer Testing
 */

import type { AuthPlatformUser } from '../../server/interfaces/platform-user-repository.interface'
import type { PlatformUserPortAdapter } from '../platform-user-conformance.types'
import { applyKind, type Perturbation, type RecordedCall } from './message-probes'

/** What a wrapped repository does with the answer of each call. */
type Decide = (index: number, method: string, result: unknown) => unknown

/** An adapter whose repository and seed answer through `decide`, numbered in call order. */
function wrapAdapter(adapter: PlatformUserPortAdapter, decide: Decide): PlatformUserPortAdapter {
  let calls = 0
  const count = (): number => calls++
  const repository = new Proxy(adapter.repository, {
    get(target, name) {
      const member: unknown = Reflect.get(target, name)
      if (typeof member !== 'function') return member
      return async (...args: unknown[]): Promise<unknown> => {
        const index = count()
        return decide(index, String(name), await Reflect.apply(member, target, args))
      }
    }
  })
  return {
    ...adapter,
    repository,
    seed: async (account) => {
      const index = count()
      // A perturbation may hand back anything, which is what the kit's checks are written to catch.
      return decide(index, 'seed', await adapter.seed(account)) as AuthPlatformUser
    }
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
