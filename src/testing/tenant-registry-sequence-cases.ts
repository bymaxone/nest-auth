/**
 * @fileoverview The sequence rule of the tenant registry port: a fixed script of writes runs against the
 * registry under test and against the in-memory registry, the model. Before the first write and after every
 * step, the answer of the step and what the three lookups answer for every id, label and domain the script
 * uses, held, released, refused or near a held one, must equal the model's.
 *
 * @layer Testing
 */

import type {
  AuthTenant,
  ITenantRegistry,
  NewAuthTenant,
  TenantPatch
} from '../server/interfaces/tenant-registry.interface'
import { isTenantConflict } from '../shared/utils/tenant-conflict'
import { createInMemoryTenantRegistry } from './in-memory-tenant-registry'
import { expectThat, must, type TenantKit, type TenantKitCase } from './tenant-registry-case-kit'
import { fieldsOff } from './tenant-registry-state-helpers'
import { freshDomain, listOf, mapOf, shouted, tag } from './tenant-registry-write-helpers'

/** What a call answered, as the sequence compares it: a row, or the word for `null`, a failure or a conflict. */
type Answer = string | AuthTenant

/** The lookups, which every registry has. */
type Lookups = Pick<ITenantRegistry, 'findById' | 'findByHostLabel' | 'findByDomain'>

/** A registry that holds every optional method. */
type FullRegistry = Required<ITenantRegistry>

/** Runs one step on the model and then on the registry, compares both answers, then compares every lookup. */
type Run = (what: string, op: string, call: (onModel: boolean) => Promise<unknown>) => Promise<void>

/** The answer of a call: its row, or the word for what it returned or rejected with. */
async function answerOf(call: Promise<unknown>): Promise<Answer> {
  try {
    const value = await call
    return value === null ? 'null' : (value as Answer)
  } catch (error) {
    return isTenantConflict(error) ? `conflict:${error.field}` : 'rejected'
  }
}

/** How an answer differs from the model's: `null` when it does not, else the fields or words, expected against received. */
function differs(found: Answer, wanted: Answer): string | null {
  if (typeof found === 'string' || typeof wanted === 'string')
    return found === wanted
      ? null
      : `expected ${JSON.stringify(wanted)}, received ${JSON.stringify(found)}`
  const read = (row: AuthTenant, field: string): string =>
    JSON.stringify(row[field as keyof AuthTenant])
  const off = fieldsOff(found, wanted)
  return off.length === 0
    ? null
    : off.map((f) => `${f} expected ${read(wanted, f)}, received ${read(found, f)}`).join('; ')
}

const instant = (month: number, day: number): Date => new Date(Date.UTC(2031, month, day))

/** An instant with milliseconds, so a store that keeps whole seconds changes it. */
const exact = (month: number, day: number): Date =>
  new Date(Date.UTC(2031, month, day, 7, 8, 9, 123))

/** The tenants the script holds, one per status and one more suspended, and the values it moves between them. */
interface Cast {
  A: NewAuthTenant
  B: NewAuthTenant
  C: NewAuthTenant
  D: NewAuthTenant
  spare: { label: string; domains: string[] }
}

/** A tenant in a status, as the port allows it: `deletionScheduledFor` is set exactly when it is pending_deletion. */
function castOf(kit: TenantKit): Cast {
  const held = (over: Partial<NewAuthTenant>): NewAuthTenant =>
    kit.fresh({ domains: [freshDomain(kit)], metadata: mapOf('k', tag(kit)), ...over })
  const suspended = { status: 'suspended', suspendedAt: instant(2, 3) } as const
  return {
    A: held({ status: 'active', domains: [freshDomain(kit), freshDomain(kit)] }),
    B: held(suspended),
    C: held({ ...suspended, status: 'pending_deletion', deletionScheduledFor: instant(4, 5) }),
    D: held(suspended),
    spare: { label: tag(kit), domains: [freshDomain(kit), freshDomain(kit)] }
  }
}

/** One step of an update: how far its version is from the stored one, and the id it names when not the row's own. */
interface Aim {
  delta?: number
  id?: string
}

/** The script: the steps that write on both registries, and the lookups that compare them. */
interface Script {
  watch: (row: NewAuthTenant) => void
  check: (what: string) => Promise<void>
  put: (what: string, row: NewAuthTenant) => Promise<void>
  create: (what: string, row: NewAuthTenant) => Promise<void>
  update: (what: string, row: NewAuthTenant, patch: TenantPatch, aim?: Aim) => Promise<void>
}

/** The values the lookups ask for. */
interface Keys {
  ids: Set<string>
  labels: Set<string>
  domains: Set<string>
}

/** The keys a row adds to the lookups: its own, and values near them that no tenant holds. */
function keysOf(keys: Keys, row: NewAuthTenant): void {
  for (const id of [row.id, `${row.id} `, shouted(row.id)]) keys.ids.add(id)
  const unrelated = 'unrelated.test'
  const label = String(row.hostLabel)
  keys.labels.add(label)
  keys.labels.add(`${label}.${unrelated}`)
  for (const domain of row.domains) {
    keys.domains.add(domain)
    keys.domains.add(`www.${domain}`)
    keys.domains.add(`${String(row.hostLabel)}.${unrelated}`)
  }
}

/** The script over the registry of a kit, with its model, its keys and its step count. */
function comparing(
  kit: TenantKit,
  model: FullRegistry,
  keys: Keys
): Pick<Script, 'check'> & { run: Run } {
  let step = 0
  const same = (what: string, op: string, found: Answer, wanted: Answer): void => {
    const off = differs(found, wanted)
    expectThat(off === null, `state.sequence step ${step} (${what}): ${op}: ${String(off)}`)
  }
  const ask = async (
    what: string,
    op: string,
    from: (r: Lookups) => Promise<unknown>
  ): Promise<void> =>
    same(what, op, await answerOf(from(kit.registry)), await answerOf(from(model)))
  const check = async (what: string): Promise<void> => {
    for (const id of keys.ids) await ask(what, `findById(${id})`, async (r) => await r.findById(id))
    for (const label of keys.labels)
      await ask(what, `findByHostLabel(${label})`, async (r) => await r.findByHostLabel(label))
    for (const domain of keys.domains)
      await ask(what, `findByDomain(${domain})`, async (r) => await r.findByDomain(domain))
  }
  const run = async (
    what: string,
    op: string,
    call: (onModel: boolean) => Promise<unknown>
  ): Promise<void> => {
    step += 1
    const wanted = await answerOf(call(true))
    same(what, op, await answerOf(call(false)), wanted)
    await check(what)
  }
  return { check, run }
}

/** The script of one registry: every step runs on the registry and on the model, and the answers are compared. */
function scriptOf(kit: TenantKit): Script {
  const model = createInMemoryTenantRegistry().registry
  const keys: Keys = { ids: new Set(), labels: new Set(), domains: new Set() }
  const { check, run } = comparing(kit, model, keys)
  const copy = (row: NewAuthTenant): NewAuthTenant => ({
    ...row,
    domains: [...row.domains],
    metadata: { ...row.metadata }
  })
  const watch = (row: NewAuthTenant): void => keysOf(keys, row)
  return {
    watch,
    check,
    put: async (what, row): Promise<void> => {
      await run(what, `store ${row.id}`, async (onModel) =>
        onModel ? await model.create(copy(row)) : await kit.store(copy(row))
      )
    },
    create: async (what, row): Promise<void> => {
      watch(row)
      await run(what, `create ${row.id}`, async (onModel) =>
        onModel ? await model.create(copy(row)) : await kit.creator()(copy(row))
      )
    },
    update: async (what, row, patch, { delta = 0, id = row.id } = {}): Promise<void> => {
      const version = must(await model.findById(row.id)).version + delta
      const given = (): TenantPatch =>
        patch.domains === undefined ? { ...patch } : { ...patch, domains: [...patch.domains] }
      await run(what, `update ${id} at version ${version}`, async (onModel) =>
        onModel
          ? await model.update(id, version, given())
          : await kit.updater()(id, version, given())
      )
    }
  }
}

/** Steps 1 and 2: the four tenants are stored, and every create that takes a value one of three holds is refused. */
async function claims(seq: Script, kit: TenantKit, cast: Cast): Promise<void> {
  for (const row of [cast.A, cast.B, cast.C, cast.D]) await seq.put('a tenant is stored', row)
  if (kit.registry.create === undefined) return
  for (const holder of [cast.A, cast.B, cast.C]) {
    const status = `held by a ${holder.status} tenant`
    await seq.create(`create refused: id ${status}`, kit.fresh({ id: holder.id }))
    await seq.create(`create refused: label ${status}`, kit.fresh({ hostLabel: holder.hostLabel }))
    const domains = [freshDomain(kit), String(holder.domains[0])]
    await seq.create(`create refused: domain ${status}`, kit.fresh({ domains }))
  }
}

/** The display name the sequence gives tenant A, and later repeats. */
const RENAMED = 'renamed by the sequence'

/** The key of a patch that each tenant of the script is changed through on its own; a new key does not compile. */
const ALONE: Record<
  keyof TenantPatch,
  { of: (cast: Cast) => NewAuthTenant; patch: (cast: Cast) => TenantPatch }
> = {
  displayName: { of: (cast) => cast.A, patch: () => ({ displayName: RENAMED }) },
  hostLabel: { of: (cast) => cast.A, patch: (cast) => ({ hostLabel: cast.spare.label }) },
  domains: {
    of: (cast) => cast.A,
    patch: (cast) => ({ domains: listOf(String(cast.A.domains[1]), String(cast.spare.domains[0])) })
  },
  metadata: { of: (cast) => cast.A, patch: () => ({ metadata: mapOf('k2', 'x') }) },
  status: { of: (cast) => cast.B, patch: () => ({ status: 'active' }) },
  suspendedAt: { of: (cast) => cast.D, patch: () => ({ suspendedAt: exact(5, 6) }) },
  deletionScheduledFor: {
    of: (cast) => cast.C,
    patch: () => ({ deletionScheduledFor: exact(6, 7) })
  }
}

/** Steps 3 to 5: each key alone, refused at a version below and above, refused for a near-miss id, then applied. */
async function eachKeyAlone(seq: Script, cast: Cast): Promise<void> {
  for (const [key, { of, patch }] of Object.entries(ALONE)) {
    const row = of(cast)
    const what = `${key} alone`
    await seq.update(`${what}, version below the stored one`, row, patch(cast), { delta: -1 })
    await seq.update(`${what}, version above the stored one`, row, patch(cast), { delta: 1 })
    for (const id of [`${row.id} `, shouted(row.id)])
      await seq.update(`${what}, id near the stored one`, row, patch(cast), { id })
    await seq.update(what, row, patch(cast))
  }
}

/** Step 6: a domain list that keeps one and drops one, then empties, then takes another; metadata with the same keys. */
async function replacements(seq: Script, cast: Cast): Promise<void> {
  const [kept, other] = [String(cast.spare.domains[0]), String(cast.spare.domains[1])]
  for (const domains of [listOf(kept), [], listOf(other)])
    await seq.update('domains replaced', cast.A, { domains })
  await seq.update('display name repeated, as the tenant already holds it', cast.A, {
    displayName: RENAMED
  })
  await seq.update('metadata with the same keys and a new value', cast.A, {
    metadata: mapOf('k2', 'y')
  })
}

/** Step 7: a tenant is suspended and then scheduled for deletion, each in one patch. */
async function statusMoves(seq: Script, cast: Cast): Promise<void> {
  await seq.update('enters suspended', cast.A, { status: 'suspended', suspendedAt: instant(7, 8) })
  await seq.update('enters pending_deletion', cast.A, {
    status: 'pending_deletion',
    deletionScheduledFor: instant(8, 9)
  })
}

/** The last step: a tenant leaves pending_deletion, clearing its deletion instant in the same patch. */
async function leavesDeletion(seq: Script, cast: Cast): Promise<void> {
  await seq.update('leaves pending_deletion', cast.C, {
    status: 'active',
    deletionScheduledFor: null
  })
}

/** Step 8: a label and a domain a tenant gave up are taken by another tenant, by update and by create. */
async function releases(seq: Script, kit: TenantKit, cast: Cast): Promise<void> {
  const label = String(cast.A.hostLabel)
  await seq.update('takes a label another gave up', cast.D, { hostLabel: label })
  await seq.update('gives its label up', cast.A, { hostLabel: null })
  await seq.update('takes the label just given up', cast.B, { hostLabel: cast.spare.label })
  await seq.update('takes a domain another gave up', cast.B, {
    domains: listOf(String(cast.B.domains[0]), String(cast.A.domains[0]))
  })
  if (kit.registry.create === undefined) return
  const taken = kit.fresh({
    hostLabel: cast.B.hostLabel,
    domains: listOf(String(cast.A.domains[1]), String(cast.spare.domains[0]))
  })
  await seq.create('create takes a label and domains others gave up or emptied away', taken)
}

/** Step 9: an update that takes a label or a domain held by a tenant in each status is refused. */
async function refusals(seq: Script, cast: Cast): Promise<void> {
  const held = [
    ['active', cast.B, cast.spare.label],
    ['suspended', cast.D, String(cast.A.hostLabel)],
    ['pending_deletion', cast.C, String(cast.C.hostLabel)]
  ] as const
  for (const [status, holder, hostLabel] of held) {
    await seq.update(`label held by a ${status} tenant`, cast.A, { hostLabel })
    await seq.update(`domain held by a ${status} tenant`, cast.A, {
      domains: listOf(String(holder.domains[0]))
    })
  }
}

/** The cases of the sequence rule. */
export const sequenceCases: readonly TenantKitCase[] = [
  {
    name: 'state.sequence',
    run: async (kit: TenantKit): Promise<void> => {
      const cast = castOf(kit)
      const seq = scriptOf(kit)
      for (const row of [cast.A, cast.B, cast.C, cast.D]) seq.watch(row)
      seq.watch(kit.fresh({ hostLabel: cast.spare.label, domains: cast.spare.domains }))
      await seq.check('before any write')
      await claims(seq, kit, cast)
      kit.updater() // a registry without `update` stops here, as skipped
      await eachKeyAlone(seq, cast)
      await replacements(seq, cast)
      await statusMoves(seq, cast)
      await releases(seq, kit, cast)
      await refusals(seq, cast)
      await leavesDeletion(seq, cast)
    }
  }
]
