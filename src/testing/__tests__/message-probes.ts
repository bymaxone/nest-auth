/**
 * @fileoverview Perturbs one answer of a correct store, so a spec can pin the exact failure message
 * of an assertion. A perturbation is named by the position of the call it alters and by a kind
 * string; both are plain data, so a table of them replays without any generator. Spec-only.
 *
 * @layer Testing
 */

import type { WorkspacePortAdapter } from '../workspace-conformance.types'

/** One answer of a port, as the correct store gave it. */
export interface RecordedCall {
  readonly method: string
  readonly result: unknown
}

/** The call to alter and how. */
export interface Perturbation {
  readonly call: number
  readonly kind: string
}

const TEXT = 'perturbed'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The kinds that make sense for the shape of one answer. */
export function kindsFor(result: unknown): string[] {
  if (Array.isArray(result)) return ['null', 'empty', 'rev', 'dup']
  if (typeof result === 'string') return ['null', 'text']
  if (typeof result === 'number') return ['null', 'num']
  if (typeof result === 'boolean') return ['null', 'flip']
  if (!isRecord(result)) return ['text']
  const fields = Object.entries(result).flatMap(([key, value]) => {
    const own = [`field:${key}:null`, `field:${key}:text`]
    if (Array.isArray(value)) own.push(`field:${key}:empty`, `field:${key}:rev`, `field:${key}:dup`)
    return own
  })
  return ['null', 'text', ...fields]
}

/** One value altered the way a kind says. */
function alter(value: unknown, kind: string): unknown {
  if (kind === 'null') return null
  if (kind === 'text') return TEXT
  if (kind === 'num') return typeof value === 'number' ? value + 1 : 1
  if (kind === 'flip') return value !== true
  if (kind === 'empty') return []
  if (kind === 'swap') return [TEXT]
  const items = Array.isArray(value) ? value : []
  if (kind === 'rev') return [...items].reverse()
  return [...items, ...items.slice(0, 1)]
}

/** A value altered at a dotted path of keys and positions, the way a kind says. */
function alterAt(value: unknown, path: readonly string[], how: string): unknown {
  const [head, ...rest] = path
  if (head === undefined) return alter(value, how)
  if (Array.isArray(value)) {
    return value.map((item: unknown, i) => (String(i) === head ? alterAt(item, rest, how) : item))
  }
  if (!isRecord(value)) return alter(value, how)
  return { ...value, [head]: alterAt(value[head], rest, how) }
}

/** An answer altered the way a kind says. */
export function applyKind(result: unknown, kind: string): unknown {
  const [scope, key, how] = kind.split(':')
  if (scope !== 'field' || key === undefined || how === undefined || !isRecord(result)) {
    return alter(result, kind)
  }
  return alterAt(result, key.split('.'), how)
}

/** What a wrapped port does with the answer of each call. */
type Decide = (index: number, method: string, result: unknown) => unknown

/** A port whose async methods answer through `decide`, numbered across both ports of an adapter. */
function wrapPort<P extends object>(port: P, count: () => number, decide: Decide): P {
  const wrapped: Record<string, unknown> = {}
  for (const [name, member] of Object.entries(port)) {
    wrapped[name] =
      typeof member === 'function'
        ? async (...args: unknown[]): Promise<unknown> => {
            const index = count()
            const result: unknown = await (member as (...a: unknown[]) => Promise<unknown>)(...args)
            return decide(index, name, result)
          }
        : member
  }
  return wrapped as P
}

/** An adapter whose two ports answer through `decide`. */
function wrapAdapter(adapter: WorkspacePortAdapter, decide: Decide): WorkspacePortAdapter {
  let calls = 0
  const count = (): number => calls++
  return {
    ...adapter,
    workspaces: wrapPort(adapter.workspaces, count, decide),
    memberships: wrapPort(adapter.memberships, count, decide)
  }
}

/** An adapter that records every answer its ports give, in call order. */
export function recording(
  adapter: WorkspacePortAdapter,
  into: RecordedCall[]
): WorkspacePortAdapter {
  return wrapAdapter(adapter, (index, method, result) => {
    into[index] = { method, result }
    return result
  })
}

/** An adapter that alters the one answer a perturbation names. */
export function perturbed(adapter: WorkspacePortAdapter, p: Perturbation): WorkspacePortAdapter {
  return wrapAdapter(adapter, (index, _method, result) =>
    index === p.call ? applyKind(result, p.kind) : result
  )
}
