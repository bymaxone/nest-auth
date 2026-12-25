/**
 * @fileoverview Wrong registries of the tenant registry kit that leave a mark only one read of the state
 * can see: a refused write that keeps a value reserved, a refusal that leaves a row behind under one of
 * the values it named, a patch key that is dropped, a version that is accepted from the future, and rows
 * that are shared with the caller through an update or a list.
 *
 * @layer Testing
 */

import type {
  AuthTenant,
  NewAuthTenant,
  TenantPatch
} from '../../server/interfaces/tenant-registry.interface'
import { tenantConflict, type TenantConflictField } from '../../shared/utils/tenant-conflict'
import { sound, type FullRegistry, type WrongStore } from './tenant-wrong-store-tools'
import { snapshot } from '../tenant-registry-state-helpers'

/** A tenant that says nothing but what it is given. */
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

const isLoud = (domains: readonly string[] | undefined): boolean =>
  domains?.some((domain) => domain !== domain.toLowerCase()) === true

/** The values a write names under one field, in the form a store compares them in. */
const valuesOf = (
  field: TenantConflictField,
  named: { id?: string; hostLabel?: string | null; domains?: readonly string[] }
): string[] => {
  if (field === 'id') return named.id === undefined ? [] : [named.id]
  if (field === 'hostLabel') return named.hostLabel == null ? [] : [named.hostLabel]
  return (named.domains ?? []).map((domain) => domain.toLowerCase())
}

/** A store that keeps every value of the field that a refused write named, and conflicts on it later. */
function reserving(field: TenantConflictField): FullRegistry {
  const b = sound()
  const reserved = new Set<string>()
  const keep = (named: Parameters<typeof valuesOf>[1]): void =>
    valuesOf(field, named).forEach((value) => reserved.add(value))
  return {
    ...b,
    create: async (input) => {
      if (valuesOf(field, input).some((value) => reserved.has(value))) throw tenantConflict(field)
      try {
        return await b.create(input)
      } catch (error) {
        keep(input)
        throw error
      }
    },
    update: async (id, version, patch) => {
      try {
        const answer = await b.update(id, version, patch)
        if (typeof answer === 'string') keep({ ...patch, id })
        return answer
      } catch (error) {
        keep({ ...patch, id })
        throw error
      }
    }
  }
}

/** A store that refuses a domain that is not lower case, after it has run `leave`. */
function refusingLoud(leave: {
  create?: (b: FullRegistry, input: NewAuthTenant) => Promise<unknown>
  update?: (b: FullRegistry, id: string, version: number) => Promise<unknown>
}): FullRegistry {
  const b = sound()
  const refuse = (): never => {
    throw new Error('check constraint: a domain must be lower case')
  }
  return {
    ...b,
    create: async (input) => {
      if (!isLoud(input.domains)) return await b.create(input)
      await leave.create?.(b, input)?.catch(() => undefined)
      return refuse()
    },
    update: async (id, version, patch) => {
      if (!isLoud(patch.domains)) return await b.update(id, version, patch)
      await leave.update?.(b, id, version)?.catch(() => undefined)
      return refuse()
    }
  }
}

/** A store whose update leaves one key of the patch out. */
function dropping(key: keyof TenantPatch): FullRegistry {
  const b = sound()
  return {
    ...b,
    update: async (id, version, patch) => {
      const { [key]: _dropped, ...rest } = patch
      return await b.update(id, version, rest)
    }
  }
}

/** A store whose lookup changes the row it finds when the row has the given status. */
function reading(
  lookup: 'findById' | 'findByHostLabel' | 'findByDomain',
  change: (row: AuthTenant) => AuthTenant,
  status: AuthTenant['status']
): FullRegistry {
  const b = sound()
  const through =
    <K extends typeof lookup>(name: K): FullRegistry[K] =>
    async (key: string): Promise<AuthTenant | null> => {
      const row = await b[name](key)
      return row !== null && row.status === status && name === lookup ? change(row) : row
    }
  return {
    ...b,
    findById: through('findById'),
    findByHostLabel: through('findByHostLabel'),
    findByDomain: through('findByDomain')
  }
}

/** A store that hands out one object for every answer about a row of one version. */
function sharing(): { share: (row: AuthTenant) => AuthTenant } {
  const kept = new Map<string, AuthTenant>()
  return {
    share: (row) => {
      const key = `${row.id}:${row.version}`
      kept.set(key, kept.get(key) ?? row)
      return kept.get(key) ?? row
    }
  }
}

const dropped = (key: keyof TenantPatch): WrongStore => ({
  name: `an update that leaves the ${key} of the patch out`,
  make: () => dropping(key),
  cases: ['state.sequence'],
  message: /step \d+ .*expected .*received/
})

/** A store that hands the same object for one field of a row back to every reader of that row version. */
function aliasing(field: 'domains' | 'metadata' | 'createdAt'): FullRegistry {
  const b = sound()
  const kept = new Map<string, unknown>()
  const share = <T extends AuthTenant | null>(row: T): T => {
    if (row === null) return row
    const key = `${row.id}:${row.version}`
    if (!kept.has(key)) kept.set(key, row[field])
    return { ...row, [field]: kept.get(key) }
  }
  return {
    ...b,
    create: async (input) => share(await b.create(input)),
    findById: async (id) => share(await b.findById(id)),
    findByHostLabel: async (label) => share(await b.findByHostLabel(label)),
    findByDomain: async (domain) => share(await b.findByDomain(domain))
  }
}

/**
 * A registry whose lookup by id answers one stored row object for every reader, and puts the stored value
 * back on it before each answer: the lists and the dates, and every plain field but `kept`. With no `kept`,
 * every plain field is shared.
 */
function sharingTheOuterRow(
  kept: keyof AuthTenant | null,
  only?: AuthTenant['status']
): FullRegistry {
  const b = sound()
  const held = new Map<string, { outer: AuthTenant; inner: AuthTenant }>()
  return {
    ...b,
    findById: async (id) => {
      const row = await b.findById(id)
      if (row === null) return row
      const key = `${row.id}:${row.version}`
      const entry = held.get(key) ?? { outer: row, inner: snapshot(row) }
      held.set(key, entry)
      const { domains, metadata, createdAt, suspendedAt, deletionScheduledFor, ...plain } =
        snapshot(entry.inner)
      const restored = { domains, metadata, createdAt, suspendedAt, deletionScheduledFor }
      if (kept === null) return Object.assign(entry.outer, restored)
      if (only === undefined || entry.inner.status === only) Reflect.deleteProperty(plain, kept)
      return Object.assign(entry.outer, restored, plain)
    }
  }
}

/**
 * A store whose create hands back the very object it keeps: a caller that changes the answer changes
 * the stored row, and every later read, write and list answers from that row.
 */
function sharingTheCreateResult(): FullRegistry {
  const b = sound()
  const live = new Map<string, AuthTenant>()
  const copies = (match: (row: AuthTenant) => boolean): AuthTenant[] =>
    [...live.values()].filter(match).map(snapshot)
  return {
    ...b,
    create: async (input) => {
      const row = await b.create(input)
      live.set(row.id, row)
      return row
    },
    findById: async (id) => copies((row) => row.id === id)[0] ?? null,
    findByHostLabel: async (label) => copies((row) => row.hostLabel === label)[0] ?? null,
    findByDomain: async (domain) => copies((row) => row.domains.includes(domain))[0] ?? null,
    update: async (id, version, patch) => {
      const row = live.get(id)
      if (row === undefined) return 'not_found'
      if (row.version !== version) return 'stale'
      Object.assign(row, patch, { version: version + 1 })
      return snapshot(row)
    },
    list: async (params) => ({
      items: copies((row) => row.displayName.includes(params.search ?? '')),
      nextCursor: null
    })
  }
}

/** One store per listed case, so that each case must be the one that fails. */
const perCase = (stores: readonly WrongStore[]): WrongStore[] =>
  stores.flatMap((store) => store.cases.map((name) => ({ ...store, cases: [name] })))

/** The wrong stores whose mark only a full read of the state, or a create after it, can see. */
export const wrongResidue: readonly WrongStore[] = perCase([
  {
    name: 'a store that keeps the id of a refused write reserved',
    make: () => reserving('id'),
    cases: ['state.create.refused.host-label', 'state.update.refused.not-found'],
    message: /must be free for one create to take together/
  },
  {
    name: 'a store that keeps the label of a refused write reserved',
    make: () => reserving('hostLabel'),
    cases: ['state.create.refused.domain', 'state.update.refused.stale'],
    message: /must be free for one create to take together/
  },
  {
    name: 'a store that keeps the domains of a refused write reserved',
    make: () => reserving('domain'),
    cases: ['state.create.refused.host-label', 'state.update.refused.stale'],
    message: /must be free for one create to take together/
  },
  dropped('displayName'),
  dropped('metadata'),
  dropped('suspendedAt'),
  dropped('deletionScheduledFor'),
  {
    name: 'an update that applies a version higher than the stored one',
    make: () => {
      const b = sound()
      return {
        ...b,
        update: async (id, version, patch) => {
          const current = await b.findById(id)
          const taken = current !== null && version > current.version ? current.version : version
          return await b.update(id, taken, patch)
        }
      }
    },
    cases: ['state.update.refused.stale'],
    message: /update must answer stale/
  },
  {
    name: 'a create refused for its id that merges its metadata into the holder',
    make: () => {
      const b = sound()
      const merged = new Map<string, Record<string, string>>()
      const overlay = <T extends AuthTenant | null>(row: T): T =>
        row === null ? row : { ...row, metadata: { ...row.metadata, ...merged.get(row.id) } }
      return {
        ...b,
        create: async (input) => {
          const holder = await b.findById(input.id)
          if (holder !== null) merged.set(holder.id, { ...input.metadata })
          return await b.create(input)
        },
        findById: async (id) => overlay(await b.findById(id))
      }
    },
    cases: ['state.create.refused.id'],
    message: /findById must return every field/
  },
  {
    name: 'an update that answers the object the next read of the row answers',
    make: () => {
      const b = sound()
      const live = new Map<string, AuthTenant>()
      return {
        ...b,
        update: async (id, version, patch) => {
          const answer = await b.update(id, version, patch)
          if (typeof answer !== 'string') live.set(answer.id, answer)
          return answer
        },
        findById: async (id) => live.get(id) ?? (await b.findById(id))
      }
    },
    cases: ['state.own-copy'],
    message: /findById must return every field/
  },
  {
    name: 'a list that hands out one object for each row of one version',
    make: () => {
      const b = sound()
      const { share } = sharing()
      return {
        ...b,
        list: async (params) => {
          const page = await b.list(params)
          return { ...page, items: page.items.map(share) }
        }
      }
    },
    cases: ['state.own-copy'],
    message: /the item list returns must return every field/
  },
  {
    name: 'a create refused for an upper-case domain that leaves a row under its id',
    make: () => refusingLoud({ create: async (b, input) => await b.create(bare(input.id, {})) }),
    cases: ['write.create.conflict.domain-case', 'write.create.concurrent.domain-case'],
    message: /a free id must resolve to nothing/
  },
  {
    name: 'a create refused for an upper-case domain that leaves a row under its label',
    make: () =>
      refusingLoud({
        create: async (b, input) =>
          await b.create(bare(`${input.id}-ghost`, { hostLabel: input.hostLabel }))
      }),
    cases: ['write.create.conflict.domain-case', 'write.create.concurrent.domain-case'],
    message: /a free label must resolve to nothing/
  },
  {
    name: 'a create refused for an upper-case domain that leaves a row under the domain',
    make: () =>
      refusingLoud({
        create: async (b, input) =>
          await b.create(
            bare(`${input.id}-ghost`, {
              domains: input.domains.map((domain) => domain.toLowerCase())
            })
          )
      }),
    cases: ['write.create.conflict.domain-case', 'write.create.concurrent.domain-case'],
    message: /a free domain must resolve to nothing/
  },
  {
    name: 'a create refused for an upper-case domain that leaves it findable in lower case only',
    make: () => {
      const leaked = new Set<string>()
      const b = refusingLoud({
        create: async (_b, input) =>
          input.domains.forEach((domain) => leaked.add(domain.toLowerCase()))
      })
      return {
        ...b,
        findByDomain: async (domain) =>
          leaked.has(domain)
            ? ({ ...bare(`ghost-${domain}`, { domains: [domain] }), version: 1 } as AuthTenant)
            : await b.findByDomain(domain)
      }
    },
    cases: ['write.create.conflict.domain-case', 'write.create.concurrent.domain-case'],
    message: /a free domain must resolve to nothing/
  },
  {
    name: 'a create refused for a domain another holds that leaves the other domains it listed',
    make: () => {
      const b = sound()
      return {
        ...b,
        create: async (input) => {
          try {
            return await b.create(input)
          } catch (error) {
            await b.create(bare(`${input.id}-ghost`, { domains: input.domains.slice(1) }))
            throw error
          }
        }
      }
    },
    cases: ['write.create.concurrent.domain'],
    message: /the loser of a create race must leave its id, label and domains free/
  },
  {
    name: 'an update that stores the patched name and returns the row as it was',
    make: () => {
      const b = sound()
      return {
        ...b,
        update: async (id, version, patch) => {
          const before = await b.findById(id)
          const result = await b.update(id, version, patch)
          return typeof result === 'string' || before === null ? result : { ...before }
        }
      }
    },
    cases: ['state.own-copy'],
    message: /the row an update returns must hold the patched name/
  },
  {
    name: 'a lookup that drops the suspension instant of a suspended tenant',
    make: () => reading('findByHostLabel', (row) => ({ ...row, suspendedAt: null }), 'suspended'),
    cases: ['read.every-status'],
    message:
      /^findByHostLabel of a suspended tenant must return every field and the version as stored, but differs in suspendedAt$/
  },
  {
    name: 'a lookup that drops the deletion instant of a pending_deletion tenant',
    make: () =>
      reading(
        'findByDomain',
        (row) => ({ ...row, deletionScheduledFor: null }),
        'pending_deletion'
      ),
    cases: ['read.every-status'],
    message:
      /^findByDomain of a pending_deletion tenant must return every field and the version as stored, but differs in deletionScheduledFor$/
  },
  {
    name: 'a lookup that reports an active tenant as suspended',
    make: () => reading('findById', (row) => ({ ...row, status: 'suspended' }), 'active'),
    cases: ['read.every-status'],
    message:
      /^findById of a active tenant must return every field and the version as stored, but differs in status$/
  },
  {
    name: 'an update refused for an upper-case domain that still bumps the version of the row',
    make: () =>
      refusingLoud({
        update: async (b, id, version) => {
          const current = await b.findById(id)
          return await b.update(id, version, { displayName: String(current?.displayName) })
        }
      }),
    cases: ['write.update.conflict', 'write.update.concurrent.domain-case'],
    message: /differs in version/
  },
  ...(['active', 'pending_deletion'] as const).map((only): WrongStore => ({
    name: `a registry that answers the stored row itself, with the status of an ${only} tenant left as a reader set it`,
    make: () => sharingTheOuterRow('status', only),
    cases: ['state.own-copy'],
    message: /must return every field/
  })),
  ...([null, 'displayName', 'hostLabel', 'version'] as const).map((field): WrongStore => ({
    name: `a registry that answers the stored row itself, with ${field ?? 'every plain field'} left as a reader set it`,
    make: () => sharingTheOuterRow(field),
    cases: ['state.own-copy'],
    message: /must return every field/
  })),
  {
    name: 'a registry whose create answers the row it stores',
    make: () => sharingTheCreateResult(),
    cases: ['state.own-copy'],
    message: /must return every field/
  },
  ...(['domains', 'metadata', 'createdAt'] as const).map((field): WrongStore => ({
    name: `a registry that hands every reader the same ${field} of a row`,
    make: () => aliasing(field),
    cases: ['state.own-copy'],
    message: /must return every field/
  }))
])
