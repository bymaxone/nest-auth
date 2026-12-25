/**
 * @fileoverview Runs the scripted sequence of the tenant registry kit against a correct store that records
 * every call it receives, and against the same store with one answer changed, so a spec can pin the script
 * itself: each call it makes, and the message a step names when its answer differs.
 *
 * @layer Testing
 */

import type { AuthTenant } from '../../server/interfaces/tenant-registry.interface'
import { tenantRegistryPortConformanceCases } from '../tenant-registry-conformance'
import { sound, type FullRegistry } from './tenant-wrong-store-tools'

/** Methods that write; the script changes a store only through these. */
const WRITES = new Set(['create', 'update'])

/** A row no step holds, handed back where a lookup found nothing. */
const STRANGER: AuthTenant = {
  id: 'stranger',
  displayName: 'stranger',
  hostLabel: null,
  domains: [],
  metadata: {},
  status: 'active',
  suspendedAt: null,
  deletionScheduledFor: null,
  version: 1,
  createdAt: new Date(0)
}

/** What a call answers once its answer is changed: a different row, a different word, or a row where there was none. */
function changed(answer: unknown): unknown {
  if (answer === null) return STRANGER
  if (typeof answer === 'string') return answer === 'stale' ? 'not_found' : 'stale'
  const row = answer as AuthTenant
  return { ...row, displayName: `${row.displayName} changed`, version: row.version + 7 }
}

/** The tape of one run: each call as `method` and its arguments, and the message the run ended with, if any. */
export interface Run {
  readonly tape: string[]
  readonly failure: string | null
}

/**
 * Runs the sequence on a correct store, changing the answer of the call numbered `at` when one is given.
 *
 * @param at - The position, from zero, of the call whose answer is changed.
 * @param rejecting - Whether that call rejects with an error of no kind the port names, in place of a changed answer.
 * @returns The calls the script made and how it ended.
 */
export async function runSequence(at?: number, rejecting = false): Promise<Run> {
  const base = sound()
  const tape: string[] = []
  const seen = async (method: string, args: unknown[], call: () => Promise<unknown>) => {
    const position = tape.length
    tape.push(`${method} ${JSON.stringify(args)}`)
    try {
      if (rejecting && position === at) throw new Error('refused')
      const answer = await call()
      return position === at ? changed(answer) : answer
    } catch (error) {
      if (position === at && !rejecting) return STRANGER
      throw error
    }
  }
  const registry: FullRegistry = {
    ...base,
    findById: async (id) =>
      (await seen('findById', [id], async () => await base.findById(id))) as never,
    findByHostLabel: async (label) =>
      (await seen(
        'findByHostLabel',
        [label],
        async () => await base.findByHostLabel(label)
      )) as never,
    findByDomain: async (domain) =>
      (await seen('findByDomain', [domain], async () => await base.findByDomain(domain))) as never,
    create: async (input) =>
      (await seen('create', [input], async () => await base.create(input))) as never,
    update: async (id, version, patch) =>
      (await seen(
        'update',
        [id, version, patch],
        async () => await base.update(id, version, patch)
      )) as never
  }
  const sequence = tenantRegistryPortConformanceCases({ registry }, { requireAll: true }).find(
    (c) => c.name === 'state.sequence'
  )
  let failure: string | null = null
  try {
    await sequence?.run()
  } catch (error) {
    failure = error instanceof Error ? error.message : String(error)
  }
  return numbered(tape, failure)
}

/**
 * Whether a draw was upper-cased. A draw of decimal digits has no letter to show it, so the words the kit
 * writes around the draw show it instead: the prefix of the id, the label and the display name, and the
 * suffix of the host name.
 */
function isShouted(prefix: string, token: string, before: string, after: string): boolean {
  return (
    /[A-F]/.test(token) ||
    prefix === 'C' ||
    /CONFORMANCE[- ]$/.test(before) ||
    after.startsWith('.CONFORMANCE.TEST')
  )
}

/** Each random value a kit draws, 12 hex digits, becomes `#` and its order of first appearance in the tape. */
function numbered(tape: readonly string[], failure: string | null): Run {
  const draw = /(?<![0-9a-f])(c?)([0-9a-f]{12})(?![0-9a-f])/gi
  const order = [
    ...new Set([...tape.join('\n').matchAll(draw)].map((m) => String(m[2]).toLowerCase()))
  ]
  const rename = (text: string): string =>
    text.replace(draw, (all: string, prefix: string, token: string, offset: number) => {
      const before = text.slice(0, offset)
      const after = text.slice(offset + all.length)
      const shouted = isShouted(prefix, token, before, after) ? 'U' : ''
      return `${prefix}#${order.indexOf(token.toLowerCase()) + 1}${shouted}`
    })
  return { tape: tape.map(rename), failure: failure === null ? null : rename(failure) }
}

/**
 * The positions of the calls a spec changes: the first call, the first lookup of each kind, and each write
 * with the lookup that follows it.
 */
export function positionsOf(tape: readonly string[]): number[] {
  const positions = new Set<number>([0])
  const first = new Set<string>()
  tape.forEach((call, index) => {
    const method = call.split(' ')[0] ?? ''
    if (WRITES.has(method)) {
      positions.add(index)
      positions.add(index + 1)
    } else if (!first.has(method)) {
      first.add(method)
      positions.add(index)
    }
  })
  return [...positions].sort((a, b) => a - b)
}
