/**
 * The platform repository the admin entry reads, and the record of which creates the host finished.
 *
 * Layer: utility.
 *
 * The guard answers a create with a copy and rejects when the host's row cannot be copied, which is after the host
 * stored it. A rejection alone cannot tell that apart from a create the host refused, so the host's `create` is
 * wrapped under the guard and notes, per data object, the answer it resolved with. Nothing here leaves `src/admin`.
 */
import { guardPlatformUserRepository } from '@bymax-one/nest-auth'
import type { IPlatformUserRepository } from '@bymax-one/nest-auth'

/** What the host's `create` resolved with, keyed by the data object that call received. */
const FINISHED = new WeakMap<object, unknown>()

/**
 * Whether the host's `create` resolved for this data object, and with what.
 *
 * @param data - The object passed to `create`.
 * @returns `finished` is true once the host's promise resolved; `row` is what it resolved with, unchecked.
 */
export function finishedCreate(data: object): { finished: boolean; row?: unknown } {
  return FINISHED.has(data) ? { finished: true, row: FINISHED.get(data) } : { finished: false }
}

/**
 * The host's repository with `create` noting the answer, every other member and the host's `this` unchanged.
 * A repository without `create` stays without it.
 */
function noting(host: IPlatformUserRepository): IPlatformUserRepository {
  return new Proxy({} as IPlatformUserRepository, {
    get(_target, key): unknown {
      const member: unknown = Reflect.get(host, key, host)
      if (typeof member !== 'function') return member
      if (key !== 'create')
        return (...args: unknown[]): unknown => Reflect.apply(member, host, args)
      return async (data: object): Promise<unknown> => {
        const row: unknown = await Reflect.apply(member, host, [data])
        FINISHED.set(data, row)
        return row
      }
    }
  })
}

/**
 * The platform repository as the admin service reads it: guarded, with the host's finished creates noted.
 *
 * @param host - The repository the host bound.
 * @returns The guarded view the admin module injects.
 */
export function guardAdminPlatformUsers(host: IPlatformUserRepository): IPlatformUserRepository {
  return guardPlatformUserRepository(noting(host))
}
