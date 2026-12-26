/**
 * @fileoverview One deliberately broken registry per rule the kit states about writes, lists and copies:
 * each must make exactly its case fail, with the message that names the rule.
 *
 * @layer Testing
 */

import type {
  AuthTenant,
  ITenantRegistry,
  NewAuthTenant,
  TenantPatch
} from '../server/interfaces/tenant-registry.interface'
import { tenantConflict } from '../shared/utils/tenant-conflict'
import { createInMemoryTenantRegistry } from './in-memory-tenant-registry'
import { runTenantRegistryPortConformance } from './tenant-registry-conformance'
import { snapshot } from './tenant-registry-state-helpers'

/** The registry of a correct in-memory store, to override one method of. */
/** A failure of the scripted sequence names its step and what each side answered. */
const SEQUENCE_STEP = /state\.sequence step \d+ \(.*\): /

const sound = (): Required<ITenantRegistry> => createInMemoryTenantRegistry().registry

/** The failures a run of the kit reports for a registry, by case name. */
async function failuresOf(registry: ITenantRegistry): Promise<Record<string, string>> {
  const report = await runTenantRegistryPortConformance({ registry }, { requireAll: true })
  return Object.fromEntries(
    report.results.filter((r) => r.status === 'failed').map((r) => [r.name, r.error ?? ''])
  )
}

/** Lets every pending call run to its next await. */
const tick = async (): Promise<void> => {
  await new Promise<void>((resolve) => setImmediate(resolve))
}

/** A store that checks, waits and then writes, so two calls in flight both pass the check. */
function racy(): Required<ITenantRegistry> {
  const rows = new Map<string, AuthTenant>()
  const base = sound()
  return {
    ...base,
    findById: async (id) => rows.get(id) ?? null,
    create: async (input: NewAuthTenant) => {
      const taken = rows.has(input.id)
      await tick()
      if (taken) throw tenantConflict('id')
      const row: AuthTenant = { ...input, version: 1 }
      rows.set(row.id, row)
      return row
    },
    update: async (id, expected, patch) => {
      const current = rows.get(id)
      if (current === undefined) return 'not_found'
      if (current.version !== expected) return 'stale'
      await tick()
      const next: AuthTenant = { ...current, ...patch, version: current.version + 1 }
      rows.set(id, next)
      return next
    }
  }
}

describe('a broken registry fails the case that states its rule', () => {
  it('two creates of one id that both win', async () => {
    const failed = await failuresOf(racy())
    expect(failed['write.create.concurrent']).toBe(
      'concurrent writes that take one id must have exactly one winner, not 2'
    )
  })

  it('two updates of one version that both apply', async () => {
    const failed = await failuresOf(racy())
    expect(failed['write.update.concurrent']).toBe(
      'two updates with one version must have one winner and one stale'
    )
  })

  describe('an update that tries the version only for some patches', () => {
    /** A store whose `update` applies the patch when `ignores` holds for it and the version is above the stored one. */
    const lenient = (ignores: (patch: TenantPatch) => boolean): ITenantRegistry => {
      const base = sound()
      return {
        ...base,
        update: async (id, version, patch) => {
          const current = await base.findById(id)
          return ignores(patch) && current !== null && version > current.version
            ? await base.update(id, current.version, patch)
            : await base.update(id, version, patch)
        }
      }
    }
    const cases: [string, (patch: TenantPatch) => boolean, string][] = [
      [
        'moves the row to suspended',
        (p) => p.status === 'suspended',
        'state.update.refused.stale-suspend'
      ],
      [
        'sets the pair status and suspendedAt',
        (p) => Object.keys(p).sort().join() === 'status,suspendedAt',
        'state.update.refused.stale-suspend-pair'
      ],
      [
        'sets the pair status and deletionScheduledFor',
        (p) => Object.keys(p).sort().join() === 'deletionScheduledFor,status',
        'state.update.refused.stale-schedule-pair'
      ]
    ]
    it.each(cases)(
      'accepts a version above the stored one when the patch %s',
      async (_name, ignores, failing) => {
        const failed = await failuresOf(lenient(ignores))
        expect(Object.keys(failed)).toContain(failing)
      }
    )
  })

  it('a losing update that answers not_found instead of stale', async () => {
    const base = sound()
    let seen = 0
    const failed = await failuresOf({
      ...base,
      update: async (id, version, patch) => {
        const answer = await base.update(id, version, patch)
        return answer === 'stale' && (seen += 1) > 0 ? 'not_found' : answer
      }
    })
    expect(failed['write.update.concurrent']).toBe(
      'two updates with one version must have one winner and one stale'
    )
  })

  it.each([
    ['above', (stored: number, expected: number): boolean => expected >= stored],
    ['below', (stored: number, expected: number): boolean => expected <= stored]
  ])('an update that accepts a version %s the stored one', async (_side, accepts) => {
    const base = sound()
    const failed = await failuresOf({
      ...base,
      update: async (id, version, patch) => {
        const current = await base.findById(id)
        const use =
          current !== null && accepts(current.version, version) ? current.version : version
        return await base.update(id, use, patch)
      }
    })
    expect(failed['state.sequence']).toMatch(SEQUENCE_STEP)
  })

  it('a registry that hands out the row it holds', async () => {
    const base = sound()
    const held = new Map<string, AuthTenant>()
    const failed = await failuresOf({
      ...base,
      findById: async (id) => {
        const row = await base.findById(id)
        if (row === null) return null
        const known = held.get(id) ?? row
        held.set(id, known)
        return known
      }
    })
    expect(failed['read.row-is-a-copy']).toBe(
      'changing a returned row must not change the stored one'
    )
  })

  describe('a registry that answers a copy on a first read and the object it holds on the next', () => {
    /** A read-only cache in front of one lookup: a miss answers a copy of the row, a hit the cached object. */
    const caching = (lookup: 'findByHostLabel' | 'findByDomain'): ITenantRegistry => {
      const base = sound()
      const cached = new Map<string, AuthTenant>()
      return {
        ...base,
        [lookup]: async (key: string) => {
          const hit = cached.get(key)
          if (hit !== undefined) return hit
          const row = await base[lookup](key)
          if (row === null) return null
          cached.set(key, snapshot(row))
          return row
        }
      }
    }
    it.each(['findByHostLabel', 'findByDomain'] as const)(
      'is refused when %s is the cached one',
      async (lookup) => {
        const failed = await failuresOf(caching(lookup))
        expect(failed['read.lookups-are-copies']).toMatch(/^a lookup after a caller changed/u)
      }
    )
  })

  describe('a registry whose lookups share one part of the row they hold', () => {
    /** Every lookup answers a new row whose part named by `shared` is the one the registry first read. */
    const sharing = (
      shared: 'domains' | 'suspendedAt' | 'deletionScheduledFor'
    ): ITenantRegistry => {
      const base = sound()
      const held = new Map<string, AuthTenant[typeof shared]>()
      const through = async (row: AuthTenant | null): Promise<AuthTenant | null> => {
        if (row === null) return null
        const part = held.get(row.id) ?? row[shared]
        held.set(row.id, part)
        return { ...row, [shared]: part }
      }
      return {
        ...base,
        findById: async (id) => await through(await base.findById(id)),
        findByHostLabel: async (label) => await through(await base.findByHostLabel(label)),
        findByDomain: async (domain) => await through(await base.findByDomain(domain))
      }
    }
    it.each(['domains', 'suspendedAt', 'deletionScheduledFor'] as const)(
      'hands out the same %s to every caller',
      async (shared) => {
        const failed = await failuresOf(sharing(shared))
        expect(failed['read.lookups-are-copies']).toMatch(/^a lookup after a caller changed/u)
      }
    )
  })

  describe('a search that is not a case-insensitive prefix of the label or the name', () => {
    /** A registry whose list filters in memory with the given test, on one unbounded page. */
    const searching = (keeps: (row: AuthTenant, search: string) => boolean): ITenantRegistry => {
      const base = sound()
      return {
        ...base,
        list: async (params) => {
          const all = await base.list({ limit: 10_000 })
          const items = all.items.filter(
            (row) =>
              (params.status === undefined || row.status === params.status) &&
              (params.search === undefined || keeps(row, params.search))
          )
          return { items: items.slice(0, params.limit), nextCursor: null }
        }
      }
    }
    const labelOf = (row: AuthTenant): string => row.hostLabel ?? ''

    it('is case-sensitive', async () => {
      const failed = await failuresOf(
        searching((row, q) => labelOf(row).startsWith(q) || row.displayName.startsWith(q))
      )
      expect(failed['list.filter.search']).toBe(
        'search must match a prefix of the label or the name, ignoring case'
      )
    })

    it('matches anywhere in the label or the name', async () => {
      const failed = await failuresOf(
        searching(
          (row, q) =>
            labelOf(row).toLowerCase().includes(q.toLowerCase()) ||
            row.displayName.toLowerCase().includes(q.toLowerCase())
        )
      )
      expect(failed['list.filter.search']).toBe('search must be a prefix, not a substring')
    })

    it('ignores the name', async () => {
      const failed = await failuresOf(
        searching((row, q) => labelOf(row).toLowerCase().startsWith(q.toLowerCase()))
      )
      expect(failed['list.filter.search-display-name']).toBe(
        'search must match a tenant with no label by its name'
      )
    })

    it('ignores the label', async () => {
      const failed = await failuresOf(
        searching((row, q) => row.displayName.toLowerCase().startsWith(q.toLowerCase()))
      )
      expect(failed['list.filter.search']).toBe(
        'search must match a prefix of the label or the name, ignoring case'
      )
    })
  })

  it('a create that rewrites createdAt', async () => {
    const base = sound()
    const failed = await failuresOf({
      ...base,
      create: async (input) =>
        await base.create({ ...input, createdAt: new Date(input.createdAt.getTime() + 1000) })
    })
    expect(failed['write.create.stores']).toBe(
      'the row create returns must hold every field as given, but differs in createdAt'
    )
  })

  it.each([
    [
      'old first',
      (old: readonly string[], given: readonly string[]): string[] => [...old, ...given]
    ],
    [
      'new first',
      (old: readonly string[], given: readonly string[]): string[] => [...given, ...old]
    ]
  ])('an update that merges lists instead of replacing them, %s', async (_order, merge) => {
    const base = sound()
    const failed = await failuresOf({
      ...base,
      update: async (id, version, patch) => {
        const current = await base.findById(id)
        const merged =
          patch.domains === undefined || current === null
            ? patch
            : { ...patch, domains: merge(current.domains, patch.domains) }
        return await base.update(id, version, merged)
      }
    })
    expect(failed['state.sequence']).toMatch(SEQUENCE_STEP)
  })

  it('an update that merges metadata instead of replacing it', async () => {
    const base = sound()
    const failed = await failuresOf({
      ...base,
      update: async (id, version, patch) => {
        const current = await base.findById(id)
        const merged = {
          ...patch,
          ...(patch.metadata === undefined || current === null
            ? {}
            : { metadata: { ...current.metadata, ...patch.metadata } })
        }
        return await base.update(id, version, merged)
      }
    })
    expect(failed['state.sequence']).toMatch(SEQUENCE_STEP)
  })

  it('a create that drops the metadata it was given', async () => {
    const base = sound()
    const failed = await failuresOf({
      ...base,
      create: async (input) => await base.create({ ...input, metadata: {} })
    })
    expect(failed['write.create.stores']).toBe(
      'the row create returns must hold every field as given, but differs in metadata'
    )
  })

  it('an update that empties the metadata instead of replacing it', async () => {
    const base = sound()
    const failed = await failuresOf({
      ...base,
      update: async (id, version, patch) =>
        await base.update(
          id,
          version,
          patch.metadata === undefined ? patch : { ...patch, metadata: {} }
        )
    })
    expect(failed['state.sequence']).toMatch(SEQUENCE_STEP)
  })

  it('an update that stores the right metadata key with another value', async () => {
    const base = sound()
    const failed = await failuresOf({
      ...base,
      update: async (id, version, patch) =>
        await base.update(
          id,
          version,
          patch.metadata === undefined
            ? patch
            : {
                ...patch,
                metadata: Object.fromEntries(Object.keys(patch.metadata).map((k) => [k, 'x']))
              }
        )
    })
    expect(failed['state.sequence']).toMatch(SEQUENCE_STEP)
  })

  it('a row whose version is not an integer', async () => {
    const base = sound()
    const failed = await failuresOf({
      ...base,
      findById: async (id) => {
        const row = await base.findById(id)
        return row === null ? null : { ...row, version: row.version + 0.5 }
      }
    })
    expect(failed['read.row-shape']).toBe('version must be an integer from 1')
  })

  it('an update that ignores the domains in the patch', async () => {
    const base = sound()
    const failed = await failuresOf({
      ...base,
      update: async (id, version, patch) => {
        const { domains: _ignored, ...rest } = patch
        return await base.update(id, version, rest)
      }
    })
    expect(failed['state.sequence']).toMatch(SEQUENCE_STEP)
  })

  it.each([0, -1])('a row whose version is %i', async (version) => {
    const base = sound()
    const failed = await failuresOf({
      ...base,
      findById: async (id) => {
        const row = await base.findById(id)
        return row === null ? null : { ...row, version }
      }
    })
    expect(failed['read.row-shape']).toBe('version must be an integer from 1')
  })

  it('a create that answers the domains in upper case', async () => {
    const base = sound()
    const failed = await failuresOf({
      ...base,
      create: async (input) => {
        const row = await base.create(input)
        return { ...row, domains: row.domains.map((domain) => domain.toUpperCase()) }
      }
    })
    expect(failed['write.create.conflict.domain-case']).toBe(
      'the arrangement must differ from the stored domain in case'
    )
  })

  it('a store that keeps ids in lower case', async () => {
    const base = sound()
    const failed = await failuresOf({
      ...base,
      create: async (input) => await base.create({ ...input, id: input.id.toLowerCase() })
    })
    expect(failed['read.find-by-id.exact']).toBe(
      'the arrangement must differ from the stored id in case'
    )
  })
})
