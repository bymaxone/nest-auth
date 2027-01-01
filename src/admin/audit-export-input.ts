/**
 * @fileoverview What an audit export call may name, read once and by name.
 *
 * The caller's object is read one time, key by key, into a copy; the read of the store and the audit
 * event are both built from that copy, so a getter or a mutation after the call cannot make them
 * differ. A name this export does not take is refused, because a filter spelled wrongly would
 * otherwise be dropped and the export would run wider than the caller asked.
 *
 * @layer Admin
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'

/** The filter names every export takes, in the order the audit event lists the ones that are set. */
const FILTERS = ['types', 'actorUserId', 'subjectUserId'] as const

/** The names every export takes besides the filters. */
const COMMON = ['actor', 'from', 'to', 'signal'] as const

/** The window, filters and stop signal of one export, as read from the call. */
export interface ReadExport {
  /** The caller, as given: checked by the method that knows what it requires. */
  actor: unknown
  /** The window start, an ISO-8601 instant, when named. */
  from?: string
  /** The window end, an ISO-8601 instant, when named. */
  to?: string
  /** The event types, when named. */
  types?: string[]
  /** Only events this user made, when named. */
  actorUserId?: string
  /** Only events about this member, when named. */
  subjectUserId?: string
  /** Ends the export, when given. */
  signal?: AbortSignal
  /** The ids that name the scope, by the names the method asked for. */
  ids: ReadonlyMap<string, string>
}

/** The refusal for a call this export cannot read. */
function malformed(): AuthException {
  return new AuthException(AUTH_ERROR_CODES.VALIDATION)
}

/**
 * Every own property of a call's input as a name and its value, each read once.
 *
 * Refused: an own symbol key, an own name not in `names`, an own accessor (enumerable or not), and a name
 * in `names` that the input only inherits, since an inherited filter would be dropped and widen the read.
 * An inherited name that is not in `names` is ignored, so a class may keep helper getters on its prototype.
 *
 * @param input - What the caller passed.
 * @param names - The names the call takes.
 * @returns A map of each own name to its value.
 * @throws {@link AuthException} `auth.validation` for any of the refusals above.
 */
export function entries(input: object, names: ReadonlySet<string>): Map<string, unknown> {
  const read = new Map<string, unknown>()
  for (const key of Reflect.ownKeys(input)) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key)
    if (typeof key !== 'string' || !names.has(key) || descriptor === undefined) throw malformed()
    if (!('value' in descriptor)) throw malformed()
    read.set(key, descriptor.value)
  }
  for (const name of names) {
    if (name in input && !read.has(name)) throw malformed()
  }
  return read
}

/** A string, or nothing when the name was not given. */
function text(read: Map<string, unknown>, name: string): string | undefined {
  const value = read.get(name)
  if (value !== undefined && (typeof value !== 'string' || value === '')) throw malformed()
  return value
}

/** The event types, copied, or nothing when none were named. */
function typesOf(read: Map<string, unknown>): string[] | undefined {
  const value = read.get('types')
  if (value === undefined) return undefined
  if (!Array.isArray(value)) throw malformed()
  const copy: string[] = []
  const items: readonly unknown[] = value
  for (const type of items) {
    if (typeof type !== 'string') throw malformed()
    copy.push(type)
  }
  return copy
}

/** The stop signal, or nothing when none was given. */
function signalOf(read: Map<string, unknown>): AbortSignal | undefined {
  const value = read.get('signal')
  if (value !== undefined && !(value instanceof AbortSignal)) throw malformed()
  return value
}

/**
 * Reads an export call once.
 *
 * @param input - What the caller passed.
 * @param ids - The names of the ids that scope this export, such as `tenantId`; each is required.
 * @returns A copy of every value, or `auth.validation` for anything that is not an object of the
 *   names this export takes with values of the right kind.
 */
export function readExport(input: unknown, ids: readonly string[]): ReadExport {
  if (typeof input !== 'object' || input === null) throw malformed()
  const read = entries(input, new Set<string>([...COMMON, ...FILTERS, ...ids]))
  const scope = new Map<string, string>()
  for (const id of ids) {
    const value = text(read, id)
    if (value === undefined) throw malformed()
    scope.set(id, value)
  }
  const from = text(read, 'from')
  const to = text(read, 'to')
  const types = typesOf(read)
  const actorUserId = text(read, 'actorUserId')
  const subjectUserId = text(read, 'subjectUserId')
  const signal = signalOf(read)
  return {
    actor: read.get('actor'),
    ids: scope,
    ...(from === undefined ? {} : { from }),
    ...(to === undefined ? {} : { to }),
    ...(types === undefined ? {} : { types }),
    ...(actorUserId === undefined ? {} : { actorUserId }),
    ...(subjectUserId === undefined ? {} : { subjectUserId }),
    ...(signal === undefined ? {} : { signal })
  }
}

/**
 * One id of the scope, by name.
 *
 * @throws {@link AuthException} `auth.validation` when the read did not ask for that name.
 */
export function idOf(read: ReadExport, name: string): string {
  const id = read.ids.get(name)
  if (id === undefined) throw malformed()
  return id
}

/**
 * The names of the filters a call narrows by, comma separated, for the audit event; never their
 * values. An empty `types` narrows nothing, as in the list, so it is not named.
 */
export function filterNames(read: ReadExport): string {
  return FILTERS.filter((name) =>
    name === 'types' ? (read.types?.length ?? 0) > 0 : read[name] !== undefined
  ).join(',')
}
