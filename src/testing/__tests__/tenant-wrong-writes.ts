/**
 * @fileoverview Wrong registries for the write rules of the tenant registry kit: values a write stores
 * differently from what it answers, fields a patch clears when it does not name them, versions that do
 * not move, values that are never released, and a refused update that still leaves a mark.
 *
 * @layer Testing
 */

import type {
  AuthTenant,
  NewAuthTenant,
  TenantPatch
} from '../../server/interfaces/tenant-registry.interface'
import { tenantConflict } from '../../shared/utils/tenant-conflict'
import { sound, type FullRegistry, type Mutate, type WrongStore } from './tenant-wrong-store-tools'

const lower = (value: string): string => value.toLowerCase()

/** A value that is not the given one, of the same kind. */
const other = (value: unknown): unknown => {
  if (value instanceof Date) return new Date(value.getTime() + 86_400_000)
  if (value === null) return new Date(Date.UTC(2040, 0, 1))
  if (value === 'active') return 'suspended'
  return typeof value === 'string' ? `${value}!` : { other: '1' }
}

/** A store that writes what `mutate` makes of an input, and answers the input it was given. */
function persistingOther(mutate: Mutate): FullRegistry {
  const base = sound()
  return {
    ...base,
    create: async (input: NewAuthTenant) => {
      const stored = await base.create(mutate(input))
      return { ...input, version: stored.version }
    }
  }
}

const differing =
  (field: keyof NewAuthTenant): Mutate =>
  (input) => ({
    ...input,
    [field]: other(input[field])
  })

const persistedFields = [
  'displayName',
  'status',
  'createdAt',
  'suspendedAt',
  'deletionScheduledFor',
  'metadata'
] as const

/** A store whose update clears a field when the patch does not name it. */
function clearingUnnamed(field: keyof TenantPatch, cleared: unknown): FullRegistry {
  const base = sound()
  return {
    ...base,
    update: async (id, version, patch) =>
      await base.update(id, version, field in patch ? patch : { ...patch, [field]: cleared })
  }
}

/** A store whose update of exactly these keys does not move the version it answers or stores. */
function hidingBump(keys: readonly string[]): FullRegistry {
  const base = sound()
  const skew = new Map<string, number>()
  const seen = (row: AuthTenant | null): AuthTenant | null =>
    row === null ? null : { ...row, version: row.version - (skew.get(row.id) ?? 0) }
  return {
    ...base,
    findById: async (id) => seen(await base.findById(id)),
    update: async (id, version, patch) => {
      const answer = await base.update(id, version + (skew.get(id) ?? 0), patch)
      if (typeof answer === 'string') return answer
      const only = Object.keys(patch).every((key) => keys.includes(key))
      if (only) skew.set(id, (skew.get(id) ?? 0) + 1)
      return seen(answer) as AuthTenant
    }
  }
}

/** A store that never releases what an update gives up, as `taken` says. */
function keeping(taken: (patch: TenantPatch) => boolean, give: (row: AuthTenant) => string[]) {
  const base = sound()
  const held = new Set<string>()
  const clash = (input: NewAuthTenant): boolean =>
    input.domains.some((d) => held.has(lower(d))) ||
    (input.hostLabel !== null && held.has(input.hostLabel))
  return {
    ...base,
    create: async (input: NewAuthTenant) => {
      if (clash(input)) throw tenantConflict('domain')
      return await base.create(input)
    },
    update: async (id: string, version: number, patch: TenantPatch) => {
      const before = await base.findById(id)
      const answer = await base.update(id, version, patch)
      if (before !== null && typeof answer !== 'string' && taken(patch)) {
        give(before).forEach((value) => held.add(lower(value)))
      }
      return answer
    }
  }
}

/** A store that writes the scalars of an update before it checks the unique values. */
function scalarsFirst(): FullRegistry {
  const base = sound()
  return {
    ...base,
    update: async (id, version, patch) => {
      try {
        return await base.update(id, version, patch)
      } catch (error) {
        const row = await base.findById(id)
        if (row !== null && patch.displayName !== undefined) {
          await base.update(id, row.version, { displayName: patch.displayName })
        }
        throw error
      }
    }
  }
}

/** A store that reserves the free domains of an update that conflicts. */
function reservingFree(): FullRegistry {
  const base = sound()
  const held = new Set<string>()
  return {
    ...base,
    create: async (input) => {
      if (input.domains.some((d) => held.has(lower(d)))) throw tenantConflict('domain')
      return await base.create(input)
    },
    update: async (id, version, patch) => {
      try {
        return await base.update(id, version, patch)
      } catch (error) {
        ;(patch.domains ?? []).forEach((d) => held.add(lower(d)))
        throw error
      }
    }
  }
}

/** A store whose lost race for an id names the wrong field, when another create is in flight. */
function namingWrongField(): FullRegistry {
  const base = sound()
  let inflight = 0
  return {
    ...base,
    create: async (input) => {
      inflight += 1
      const crowded = inflight > 1
      try {
        await new Promise<void>((resolve) => setImmediate(resolve))
        return await base.create(input)
      } catch (error) {
        throw crowded ? tenantConflict('domain') : error
      } finally {
        inflight -= 1
      }
    }
  }
}

const created = persistedFields.map((field): WrongStore => ({
  name: `a create that stores another ${field} than it answers`,
  make: () => persistingOther(differing(field)),
  cases: ['write.create.stores', 'write.create.stores-status'],
  message: new RegExp(`differs in ${field}`)
}))

const unnamed: readonly [keyof TenantPatch, unknown][] = [
  ['domains', []],
  ['metadata', {}],
  ['hostLabel', null],
  ['status', 'active'],
  ['suspendedAt', null],
  ['deletionScheduledFor', null]
]

const clearing = unnamed.map(([field, cleared]): WrongStore => ({
  name: `an update that clears ${field} when the patch does not name it`,
  make: () => clearingUnnamed(field, cleared),
  cases: ['write.update.applies'],
  message: new RegExp(`differs in ${field}`)
}))

/** The wrong stores of the write rules. */
export const wrongWrites: readonly WrongStore[] = [
  ...created,
  ...clearing,
  {
    name: 'an update of the domains alone that does not bump the version',
    make: () => hidingBump(['domains']),
    cases: ['write.update.bumps-version'],
    message: /update of domains must bump the version/
  },
  {
    name: 'an update of the metadata alone that does not bump the version',
    make: () => hidingBump(['metadata']),
    cases: ['write.update.bumps-version'],
    message: /update of metadata must bump the version/
  },
  {
    name: 'an update that never releases the domains it replaced',
    make: () =>
      keeping(
        (p) => p.domains !== undefined,
        (row) => [...row.domains]
      ),
    cases: ['write.update.replaces-lists'],
    message: /free for another tenant/
  },
  {
    name: 'an update that never releases the domains it cleared',
    make: () =>
      keeping(
        (p) => p.domains?.length === 0,
        (row) => [...row.domains]
      ),
    cases: ['write.update.clears-domains'],
    message: /free for another tenant/
  },
  {
    name: 'an update that never releases a label it cleared',
    make: () =>
      keeping(
        (p) => p.hostLabel === null,
        (row) => (row.hostLabel === null ? [] : [row.hostLabel])
      ),
    cases: ['write.update.clears-label'],
    message: /free for another tenant/
  },
  {
    name: 'a refused update that has already written the scalars',
    make: scalarsFirst,
    cases: ['write.update.conflict-writes-nothing'],
    message: /differs in displayName|must not move the version/
  },
  {
    name: 'a refused update that has reserved a free domain',
    make: reservingFree,
    cases: ['write.update.conflict-writes-nothing'],
    message: /must stay free for another tenant/
  },
  {
    name: 'a lost race for an id that names the wrong field',
    make: namingWrongField,
    cases: ['write.create.concurrent'],
    message: /id/
  }
]
