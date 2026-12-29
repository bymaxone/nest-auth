/**
 * @fileoverview Broken registries for the unique values of the tenant registry port: races between
 * different ids, a conflict that names the wrong field, case folding on update, values a write must
 * give up or never reserve, and a status filter that stops after the first page. Each must make
 * exactly its case fail, with the message that names the rule.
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

const lower = (value: string): string => value.toLowerCase()

/** The field of a label or domain another row already holds, or `null`. */
function heldBy(rows: Map<string, AuthTenant>, id: string, next: NewAuthTenant): string | null {
  for (const row of rows.values()) {
    if (row.id === id) continue
    if (next.hostLabel !== null && row.hostLabel === next.hostLabel) return 'hostLabel'
    if (next.domains.some((d) => row.domains.some((x) => lower(x) === lower(d)))) return 'domain'
  }
  return null
}

/** A store that reads the unique values, waits, and then writes: only the id is a real constraint. */
function readsBeforeWriting(): Required<ITenantRegistry> {
  const rows = new Map<string, AuthTenant>()
  const find = (match: (row: AuthTenant) => boolean): AuthTenant | null =>
    [...rows.values()].find(match) ?? null
  return {
    ...sound(),
    findById: async (id) => rows.get(id) ?? null,
    findByHostLabel: async (label) => find((row) => row.hostLabel === label),
    findByDomain: async (domain) => find((row) => row.domains.includes(domain)),
    create: async (input) => {
      const held = heldBy(rows, input.id, input)
      await tick()
      if (rows.has(input.id)) throw tenantConflict('id')
      if (held !== null) throw tenantConflict(held as 'hostLabel' | 'domain')
      const row: AuthTenant = { ...input, version: 1 }
      rows.set(row.id, row)
      return row
    },
    update: async (id, expected, patch) => {
      const current = rows.get(id)
      if (current === undefined) return 'not_found'
      if (current.version !== expected) return 'stale'
      const next: AuthTenant = { ...current, ...patch, version: current.version + 1 }
      const held = heldBy(rows, id, next)
      await tick()
      if (held !== null) throw tenantConflict(held as 'hostLabel' | 'domain')
      rows.set(id, next)
      return next
    }
  }
}

describe('a registry that checks a unique value before it writes', () => {
  it.each([
    ['write.create.concurrent.host-label', 'hostLabel'],
    ['write.create.concurrent.domain', 'domain'],
    ['write.update.concurrent.host-label', 'hostLabel'],
    ['write.update.concurrent.domain', 'domain']
  ])('lets two writers win in %s', async (name, field) => {
    const failed = await failuresOf(readsBeforeWriting())
    expect(failed[name]).toBe(
      `concurrent writes that take one ${field} must have exactly one winner, not 2`
    )
  })
})

describe('a registry whose losing writer does not name the field', () => {
  /** A correct store whose conflicts surface as the given error instead. */
  const surfacing = (as: () => Error): Required<ITenantRegistry> => {
    const base = sound()
    const asError = async <T>(call: Promise<T>): Promise<T> => {
      try {
        return await call
      } catch {
        throw as()
      }
    }
    return {
      ...base,
      create: async (input) => await asError(base.create(input)),
      update: async (id, version, patch) => await asError(base.update(id, version, patch))
    }
  }

  it.each([
    ['names another field', (): Error => tenantConflict('id'), 'hostLabel'],
    ['is not a tenant conflict', (): Error => new Error('boom'), 'hostLabel']
  ])('a loser that %s', async (_label, as, field) => {
    const failed = await failuresOf(surfacing(as))
    expect(failed['write.create.concurrent.host-label']).toBe(
      `the loser of a race for one ${field} must reject with tenantConflict naming \`${field}\``
    )
    expect(failed['write.update.concurrent.domain']).toBe(
      'the loser of a race for one domain must reject with tenantConflict naming `domain`'
    )
  })
})

describe('a registry that handles a domain case-sensitively on update', () => {
  it('accepts a held domain given in upper case', async () => {
    const base = sound()
    const failed = await failuresOf({
      ...base,
      update: async (id, version, patch) => {
        if (patch.domains === undefined) return await base.update(id, version, patch)
        const kept = patch.domains.filter((d) => d === lower(d))
        const answer = await base.update(id, version, { ...patch, domains: kept })
        return typeof answer === 'string' ? answer : { ...answer, domains: [...patch.domains] }
      }
    })
    expect(failed['write.update.conflict']).toBe('the call resolved, and a rejection was required')
  })
})

describe('a registry whose conflicting update still writes', () => {
  it('keeps the domains that were free, without moving the version', async () => {
    const base = sound()
    const kept = new Map<string, string[]>()
    const failed = await failuresOf({
      ...base,
      findById: async (id) => {
        const row = await base.findById(id)
        const domains = kept.get(id)
        return row !== null && domains !== undefined ? { ...row, domains } : row
      },
      update: async (id, version, patch) => {
        try {
          return await base.update(id, version, patch)
        } catch (error) {
          kept.set(id, [...(patch.domains ?? [])])
          throw error
        }
      }
    })
    expect(failed['write.update.conflict']).toBe(
      'a conflicting update must write nothing and keep the version'
    )
  })
})

/** A correct store whose `update` leaves out the keys the given function drops, and echoes the patch. */
function ignoring(drop: (patch: TenantPatch) => TenantPatch): Required<ITenantRegistry> {
  const base = sound()
  return {
    ...base,
    update: async (id, version, patch) => {
      const answer = await base.update(id, version, drop(patch))
      return typeof answer === 'string' ? answer : { ...answer, ...patch }
    }
  }
}

describe('a registry that echoes a value it did not give up', () => {
  it('keeps a label a patch cleared', async () => {
    const failed = await failuresOf(
      ignoring((patch) => {
        const { hostLabel, ...rest } = patch
        return hostLabel === null ? rest : patch
      })
    )
    expect(failed['write.update.clears-label']).toBe(
      'a label cleared by a patch must stop resolving'
    )
  })

  it('keeps the domains a patch emptied', async () => {
    const failed = await failuresOf(
      ignoring((patch) => {
        const { domains, ...rest } = patch
        return domains?.length === 0 ? rest : patch
      })
    )
    expect(failed['state.sequence']).toMatch(SEQUENCE_STEP)
  })

  it('stores a cleared label that it still resolves by the old label', async () => {
    const base = sound()
    const gone = new Set<string>()
    const failed = await failuresOf({
      ...base,
      update: async (id, version, patch) => {
        const before = await base.findById(id)
        const answer = await base.update(id, version, patch)
        if (patch.hostLabel === null && before?.hostLabel != null) gone.add(id)
        return answer
      },
      findById: async (id) => {
        const row = await base.findById(id)
        return row !== null && gone.has(id) ? { ...row, hostLabel: 'stale-label' } : row
      }
    })
    expect(failed['write.update.clears-label']).toBe(
      'a label cleared by a patch must be stored as cleared'
    )
  })
})

describe('a registry that stores an instant to the second', () => {
  const whole = (value: Date | null | undefined): Date | null | undefined =>
    value instanceof Date ? new Date(Math.floor(value.getTime() / 1000) * 1000) : value

  it.each(['suspendedAt', 'deletionScheduledFor'] as const)('cuts %s', async (key) => {
    const base = sound()
    const failed = await failuresOf({
      ...base,
      update: (id, version, patch) =>
        base.update(id, version, key in patch ? { ...patch, [key]: whole(patch[key]) } : patch)
    })
    expect(failed['state.sequence']).toMatch(SEQUENCE_STEP)
  })
})

describe('a registry that reserves the domains of a create that is then rejected', () => {
  /** Holds each domain before the later ones are checked, and hands out a row for a held domain. */
  function reserving(visible: boolean): Required<ITenantRegistry> {
    const base = sound()
    const held = new Map<string, true>()
    let last: AuthTenant | null = null
    return {
      ...base,
      create: async (input) => {
        for (const domain of input.domains) {
          if (held.has(lower(domain))) throw tenantConflict('domain')
          held.set(lower(domain), true)
        }
        last = await base.create(input)
        return last
      },
      findByDomain: async (domain) =>
        (await base.findByDomain(domain)) ?? (visible && held.has(lower(domain)) ? last : null)
    }
  }

  it('keeps a free domain reserved', async () => {
    const failed = await failuresOf(reserving(false))
    expect(failed['write.create.conflict-leaves-nothing']).toBe(
      'a domain that a rejected create listed before its conflict must stay free for another tenant'
    )
  })

  it('resolves a free domain to a row after the rejection', async () => {
    const base = sound()
    const failed = await failuresOf({
      ...base,
      create: async (input) => {
        try {
          return await base.create(input)
        } catch (error) {
          const [first] = input.domains
          if (first !== undefined && (await base.findByDomain(first)) === null) {
            await base.create({
              ...input,
              id: `${input.id}-orphan`,
              hostLabel: null,
              domains: [first]
            })
          }
          throw error
        }
      }
    })
    expect(failed['write.create.conflict-leaves-nothing']).toBe(
      'a rejected create must leave no row, no label and no domain behind'
    )
  })
})

describe('a registry whose status filter does not hold on every page', () => {
  it('drops the filter after the first page', async () => {
    const base = sound()
    const failed = await failuresOf({
      ...base,
      list: async (params) =>
        params.cursor === undefined || params.status === undefined
          ? await base.list(params)
          : await base.list({ limit: params.limit, cursor: params.cursor })
    })
    expect(failed['list.filter.status-pages']).toBe(
      'the status filter must apply to every page, not only the first'
    )
  })

  it('drops the filter from the third page on', async () => {
    const base = sound()
    let reads = 0
    const failed = await failuresOf({
      ...base,
      list: async (params) => {
        reads += 1
        const { status: _dropped, ...unfiltered } = params
        return reads % 3 === 0 ? await base.list(unfiltered) : await base.list(params)
      }
    })
    expect(failed['list.filter.status-pages']).toBe(
      'the status filter must apply to every page, not only the first'
    )
  })

  it('applies the filter for one status only', async () => {
    const base = sound()
    const failed = await failuresOf({
      ...base,
      list: async (params) => {
        const { status: _dropped, ...unfiltered } = params
        return await base.list(params.status === 'suspended' ? unfiltered : params)
      }
    })
    expect(failed['list.filter.status-pages']).toBe(
      'the status filter must apply to every page, not only the first'
    )
  })

  it('filters a page after cutting it, so a page holds fewer rows than the limit', async () => {
    const base = sound()
    const failed = await failuresOf({
      ...base,
      list: async (params) => {
        const { status, ...rest } = params
        const page = await base.list(rest)
        return {
          ...page,
          items: page.items.filter((row) => status === undefined || row.status === status)
        }
      }
    })
    expect(failed['list.filter.status-pages']).toBe(
      'every page must hold `limit` rows of the filter, never fewer'
    )
  })
})

describe('a registry that cannot update', () => {
  it('still runs the list cases that arrange suspended tenants by create', async () => {
    const { update: _dropped, ...withoutUpdate } = sound()
    const report = await runTenantRegistryPortConformance(
      { registry: withoutUpdate },
      { requireAll: false }
    )
    const status = (name: string): string | undefined =>
      report.results.find((r) => r.name === name)?.status

    expect(status('list.malformed-cursor')).toBe('passed')
    expect(status('list.filter.status')).toBe('passed')
    expect(status('write.update.concurrent.domain')).toBe('skipped')
  })
})
