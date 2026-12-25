/**
 * @fileoverview Wrong registries that break one promise of the tenant registry port through a path no single
 * rule names: a lookup that matches more than its key, a lookup or a list that answers another state than
 * the stored one, a refused or stale write that still leaves a mark, a row that is shared with the caller, and a
 * list that ignores its filters or pages by offset. Each is one override over a correct store. A sound
 * registry that refuses a domain that is not lower case is the one that must keep passing.
 *
 * @layer Testing
 */

import type {
  AuthTenant,
  NewAuthTenant,
  TenantPatch
} from '../../server/interfaces/tenant-registry.interface'
import { isTenantConflict } from '../../shared/utils/tenant-conflict'
import type { TenantRegistryPortAdapter } from '../tenant-registry-conformance.types'
import {
  allRows,
  prefixMatch,
  repaged,
  sound,
  type FullRegistry,
  type WrongStore
} from './tenant-wrong-store-tools'

/** A row as a lookup that forgets the state answers it: active, with nothing else but the identity. */
const forgotten = (row: AuthTenant): AuthTenant => ({
  ...row,
  status: 'active',
  suspendedAt: null,
  deletionScheduledFor: null,
  metadata: {},
  domains: [],
  version: 1
})

/** The patch with the keys that decide a lookup left out, so a store can apply "the rest". */
const withoutLabel = ({ hostLabel: _label, ...rest }: TenantPatch): TenantPatch => rest

/** A store whose `findByHostLabel` and `findByDomain` answer through `answer` for a found row. */
function answeringLookups(answer: (row: AuthTenant) => AuthTenant): FullRegistry {
  const b = sound()
  return {
    ...b,
    findByHostLabel: async (label) => {
      const row = await b.findByHostLabel(label)
      return row === null ? null : answer(row)
    },
    findByDomain: async (domain) => {
      const row = await b.findByDomain(domain)
      return row === null ? null : answer(row)
    }
  }
}

/** A store whose `update` runs `around`, with the correct update to call. */
function updating(
  around: (
    call: () => ReturnType<FullRegistry['update']>,
    id: string,
    version: number,
    patch: TenantPatch,
    b: FullRegistry
  ) => ReturnType<FullRegistry['update']>
): FullRegistry {
  const b = sound()
  return {
    ...b,
    update: async (id, version, patch) =>
      await around(async () => await b.update(id, version, patch), id, version, patch, b)
  }
}

/** A store whose `create` runs `around`, with the correct create to call. */
function creating(
  around: (
    call: () => Promise<AuthTenant>,
    input: NewAuthTenant,
    b: FullRegistry
  ) => Promise<AuthTenant>
): FullRegistry {
  const b = sound()
  return {
    ...b,
    create: async (input) => await around(async () => await b.create(input), input, b)
  }
}

/** Whether a rejection is the conflict on the given field. */
const conflictOn = (error: unknown, field: string): boolean =>
  isTenantConflict(error) && error.field === field

/** A tenant no field of which says anything, to stand in a store's own write. */
const bare = (id: string, over: Partial<NewAuthTenant>): NewAuthTenant => ({
  id,
  hostLabel: null,
  domains: [],
  displayName: id,
  status: 'active',
  createdAt: new Date(Date.UTC(2020, 0, 1)),
  suspendedAt: null,
  deletionScheduledFor: null,
  metadata: {},
  ...over
})

/**
 * Wrong stores that each break a promise through a read path, a field or an outcome that the rule of that
 * promise does not name, each with the cases that must fail for it.
 */
export const wrongAudit: readonly WrongStore[] = [
  {
    name: 'a findById that trims the id',
    make: () => {
      const b = sound()
      return { ...b, findById: async (id) => await b.findById(id.trim()) }
    },
    cases: ['read.near-miss.id'],
    message: /findById must answer null/
  },
  {
    name: 'a findById that cuts the id to 128 characters',
    make: () => {
      const b = sound()
      return { ...b, findById: async (id) => await b.findById(id.slice(0, 128)) }
    },
    cases: ['read.near-miss.id'],
    message: /findById must answer null/
  },
  {
    name: 'a findByDomain that answers a parent domain of the one asked',
    make: () => {
      const b = sound()
      return {
        ...b,
        findByDomain: async (domain) => {
          const parts = domain.split('.')
          for (let at = 0; at < parts.length - 1; at += 1) {
            const row = await b.findByDomain(parts.slice(at).join('.'))
            if (row !== null) return row
          }
          return null
        }
      }
    },
    cases: ['read.near-miss.domain'],
    message: /findByDomain must answer null/
  },
  {
    name: 'a findByHostLabel that falls back to the first label that starts with the term',
    make: () => {
      const b = sound()
      return {
        ...b,
        findByHostLabel: async (label) =>
          (await b.findByHostLabel(label)) ??
          (await allRows(b)).find((row) => row.hostLabel?.startsWith(label) === true) ??
          null
      }
    },
    cases: ['read.near-miss.label'],
    message: /findByHostLabel must answer null/
  },
  {
    name: 'a findByHostLabel and findByDomain that answer a suspended tenant as active',
    make: () => answeringLookups(forgotten),
    cases: ['state.create.applied'],
    message: /must return every field and the version as stored/
  },
  {
    name: 'a list whose items forget the state of the tenant',
    make: () => {
      const b = sound()
      return {
        ...b,
        list: async (params) => {
          const page = await b.list(params)
          return { ...page, items: page.items.map((row) => ({ ...forgotten(row), version: 0 })) }
        }
      }
    },
    cases: ['state.create.applied'],
    message: /the item list returns must return every field/
  },
  {
    name: 'a list without a search that answers an empty page',
    make: () => {
      const b = sound()
      return {
        ...b,
        list: async (params) =>
          params.search === undefined ? { items: [], nextCursor: null } : await b.list(params)
      }
    },
    cases: ['list.no-search'],
    message: /newest rows first/
  },
  {
    name: 'a list without a search that ignores the status',
    make: () => {
      const b = sound()
      return {
        ...b,
        list: async (params) => {
          const { status: _status, ...rest } = params
          return await b.list(params.search === undefined ? rest : params)
        }
      }
    },
    cases: ['list.no-search.status'],
    message: /keep only the rows of the status/
  },
  {
    name: 'a list that follows an offset cursor',
    make: () => {
      const b = sound()
      return { ...b, list: repaged(b, { matches: prefixMatch }) }
    },
    cases: ['list.keyset-while-writing'],
    message: /exactly once/
  },
  {
    name: 'a create that overwrites the holder of an id before it refuses',
    make: () =>
      creating(async (call, input, b) => {
        const holder = await b.findById(input.id)
        if (holder !== null)
          await b
            .update(holder.id, holder.version, {
              displayName: input.displayName,
              metadata: input.metadata,
              status: input.status
            })
            .catch(() => undefined)
        return await call()
      }),
    cases: ['state.create.refused.id'],
    message: /findById must return every field/
  },
  {
    name: 'a create refused for its label that leaves the loser stored without one',
    make: () =>
      creating(async (call, input, b) => {
        try {
          return await call()
        } catch (error) {
          if (conflictOn(error, 'hostLabel'))
            await b.create({ ...input, hostLabel: null, domains: [] }).catch(() => undefined)
          throw error
        }
      }),
    cases: ['state.create.refused.host-label'],
    message: /a free id must resolve to nothing/
  },
  {
    name: 'a stale update that writes the label and the domains and still answers stale',
    make: () =>
      updating(async (call, id, version, patch, b) => {
        const current = await b.findById(id)
        if (current !== null && current.version !== version) {
          await b
            .update(id, current.version, {
              ...(patch.hostLabel === undefined ? {} : { hostLabel: patch.hostLabel }),
              ...(patch.domains === undefined ? {} : { domains: patch.domains })
            })
            .catch(() => undefined)
          return 'stale'
        }
        return await call()
      }),
    cases: ['state.update.refused.stale', 'write.update.stale'],
    message: /findById must return every field|must write nothing/
  },
  {
    name: 'an update of a missing tenant that creates a ghost holding the domains',
    make: () =>
      updating(async (call, id, _version, patch, b) => {
        if ((await b.findById(id)) === null && patch.domains !== undefined)
          await b.create(bare(id, { domains: [...patch.domains] })).catch(() => undefined)
        return await call()
      }),
    cases: ['state.update.refused.not-found'],
    message: /update must answer not_found/
  },
  {
    name: 'an update refused for its label that applies the rest of the patch first',
    make: () =>
      updating(async (call, id, version, patch, b) => {
        try {
          return await call()
        } catch (error) {
          if (conflictOn(error, 'hostLabel'))
            await b.update(id, version, withoutLabel(patch)).catch(() => undefined)
          throw error
        }
      }),
    cases: ['state.update.refused.host-label'],
    message: /findById must return every field/
  },
  {
    name: 'an update of the status that also empties the domains and the metadata',
    make: () =>
      updating(
        async (_call, id, version, patch, b) =>
          await b.update(
            id,
            version,
            patch.status === undefined ? patch : { ...patch, domains: [], metadata: {} }
          )
      ),
    cases: ['state.update.applied.status'],
    message: /the row update returns must return every field/
  },
  {
    name: 'an update of the label that also empties the domains and the metadata',
    make: () =>
      updating(
        async (_call, id, version, patch, b) =>
          await b.update(
            id,
            version,
            patch.hostLabel === undefined ? patch : { ...patch, domains: [], metadata: {} }
          )
      ),
    cases: ['state.update.applied.host-label'],
    message: /the row update returns must return every field/
  },
  {
    name: 'a findByDomain and findByHostLabel that hand out one cached object',
    make: () => {
      const b = sound()
      const cached = new Map<string, AuthTenant>()
      const share = (row: AuthTenant | null): AuthTenant | null => {
        if (row === null) return null
        const key = `${row.id}:${row.version}`
        cached.set(key, cached.get(key) ?? row)
        return cached.get(key) ?? row
      }
      return {
        ...b,
        findByHostLabel: async (label) => share(await b.findByHostLabel(label)),
        findByDomain: async (domain) => share(await b.findByDomain(domain))
      }
    },
    cases: ['state.own-copy'],
    message: /findByHostLabel must return every field/
  },
  {
    name: 'an update that repeats the display name and does not bump the version',
    make: () =>
      updating(async (call, id, version, patch, b) => {
        const current = await b.findById(id)
        const repeats =
          current !== null &&
          current.version === version &&
          Object.keys(patch).length === 1 &&
          patch.displayName === current.displayName
        return repeats ? current : await call()
      }),
    cases: ['state.update.applied.display-name-repeated'],
    message: /differs in version/
  }
]

/** The adapter whose create cuts the display name at 100 characters, with a seed that does not. */
export const seedNextToWrongCreate = (): TenantRegistryPortAdapter => {
  const b = sound()
  return {
    registry: {
      ...b,
      create: async (row) => await b.create({ ...row, displayName: row.displayName.slice(0, 100) })
    },
    seed: async (row) => await b.create(row)
  }
}

/** A correct registry that refuses a domain that is not lower case, as a SQL check `domain = lower(domain)` does. */
export function lowerCaseOnly(): FullRegistry {
  const b = sound()
  const refuse = (domains: readonly string[] | undefined): void => {
    if (domains?.some((domain) => domain !== domain.toLowerCase()) === true)
      throw new Error('check constraint: a domain must be lower case')
  }
  return {
    ...b,
    create: async (row) => {
      refuse(row.domains)
      return await b.create(row)
    },
    update: async (id, version, patch) => {
      refuse(patch.domains)
      return await b.update(id, version, patch)
    }
  }
}
