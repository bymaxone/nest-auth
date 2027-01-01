/**
 * @fileoverview Writes down what a kit case asks of a store: every repository call, one line each,
 * with the ids numbered in order of appearance, the instants given as an offset from the start of
 * their day and the fields an append leaves at the kit's default left out, so the script of a case
 * is the same on every run. Spec-only.
 *
 * @layer Testing
 */

import { authEventPortConformanceCases } from '../auth-event-conformance'
import type { AuthEventPortAdapter } from '../auth-event-conformance.types'

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
const TAG = /(?<=")[0-9a-f]{8}(?=[+.x%@])/g
const INSTANT = /\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g
const DAY_MS = 86_400_000
const DEFAULTS: Record<string, unknown> = {
  type: 'login',
  plane: 'dashboard',
  reason: null,
  ip: '203.0.113.7',
  userAgent: 'conformance-agent',
  via: 'password'
}

/** What the script says about one value: ids numbered, instants as offsets, a cursor as its name. */
function render(value: unknown, numbers: Map<string, number>): string {
  const text = JSON.stringify(value, (key, member: unknown) =>
    key === 'cursor' && typeof member === 'string' ? '<cursor>' : member
  )
  return text
    .replace(TAG, '<tag>')
    .replace(INSTANT, (at) => {
      const ms = Date.parse(at)
      return `+${ms - Math.floor(ms / DAY_MS) * DAY_MS}`
    })
    .replace(UUID, (id) => {
      if (!numbers.has(id)) numbers.set(id, numbers.size + 1)
      return `#${numbers.get(id)}`
    })
}

/** An appended record: its instant, then the fields that are not the kit's own default. */
function renderAppend(record: Record<string, unknown>, numbers: Map<string, number>): string {
  const shown: Record<string, unknown> = { at: record.at }
  for (const [key, member] of Object.entries(record)) {
    if (key === 'id' || key === 'at') continue
    const isDefault =
      key in DEFAULTS
        ? DEFAULTS[key] === member
        : (key === 'email' && typeof member === 'string' && member.endsWith('@conformance.test')) ||
          (key === 'sessionFamily' && member !== null)
    if (!isDefault) shown[key] = member
  }
  return `append ${render(record.id, numbers)} ${render(shown, numbers)}`
}

/** The calls the named case makes on a store, in order, one line each. */
export async function scriptOf(name: string, adapter: AuthEventPortAdapter): Promise<string[]> {
  const lines: string[] = []
  const numbers = new Map<string, number>()
  const repository = new Proxy(adapter.repository, {
    get(target, member) {
      const method: unknown = Reflect.get(target, member)
      if (typeof method !== 'function') return method
      return async (...args: unknown[]): Promise<unknown> => {
        lines.push(
          member === 'append'
            ? renderAppend(args[0] as Record<string, unknown>, numbers)
            : `${String(member)} ${args.map((arg) => render(arg, numbers)).join(' ')}`
        )
        return Reflect.apply(method, target, args)
      }
    }
  })
  await adapter.reset?.()
  const found = authEventPortConformanceCases(
    { ...adapter, repository },
    { requireAll: true }
  ).find((c) => c.name === name)
  await found?.run()
  return lines
}
