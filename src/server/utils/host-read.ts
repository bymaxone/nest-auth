/**
 * @fileoverview The boundary where the library reads what the host owns: the options it returns and the records
 * its repositories return.
 *
 * A host object can throw from any read (a getter, a Proxy, a revoked handle). The options are read once, inside
 * {@link readHostOptions}, and each record a repository returns is copied once, inside {@link guardRepository}, so
 * a failed read ends in the library's own error with the host's error as its `cause`, and the rest of the library
 * reads plain values.
 *
 * @layer Utility
 */

import { types } from 'node:util'

import { HttpException } from '@nestjs/common'
import type { Provider } from '@nestjs/common'

import {
  BYMAX_AUTH_API_KEY_REPOSITORY,
  BYMAX_AUTH_EVENT_REPOSITORY,
  GUARDED_API_KEY_REPOSITORY,
  GUARDED_AUTH_EVENT_REPOSITORY,
  GUARDED_MEMBERSHIP_REPOSITORY,
  GUARDED_PLATFORM_USER_REPOSITORY,
  GUARDED_USER_REPOSITORY,
  GUARDED_WORKSPACE_AUDIT_REPOSITORY,
  GUARDED_WORKSPACE_REPOSITORY,
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from '../bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { IPlatformUserRepository } from '../interfaces/platform-user-repository.interface'
import type { IUserDirectoryRepository } from '../interfaces/user-directory-repository.interface'
import type { IUserRepository } from '../interfaces/user-repository.interface'
import type { IWorkspaceRepository } from '../interfaces/workspace-repository.interface'
import {
  applyFunction,
  createObject,
  defineKey,
  getDescriptor,
  getKey,
  hasOwn,
  prototypeOf
} from './captured-builtins'
import { readOwnOrClass } from './own-or-class'
import {
  API_KEY_REPOSITORY_CONTRACT,
  AUTH_EVENT_REPOSITORY_CONTRACT,
  CREDENTIAL_FIELDS,
  MEMBERSHIP_REPOSITORY_CONTRACT,
  PLATFORM_USER_REPOSITORY_CONTRACT,
  USER_DIRECTORY_REPOSITORY_CONTRACT,
  USER_REPOSITORY_CONTRACT,
  WORKSPACE_AUDIT_REPOSITORY_CONTRACT,
  WORKSPACE_REPOSITORY_CONTRACT,
  type ErasedContract,
  type ErasedRepositoryContract
} from './repository-contracts'
import { checked, pinned } from './settle'

/** The most elements of an array and the most keys of an object a copy follows; a host that answers more is refused. */
const MAX_BREADTH = 100_000

/** The most nodes one read follows in all (list elements, record keys, strings of lists). */
const MAX_NODES = 1_000_000

/** What one read keeps: the copies made, by value and contract, and the nodes it may still follow. */
interface Read {
  readonly copies: WeakMap<object, Map<ErasedContract, unknown>>
  nodes: number
}

/** What was already copied from a value under a contract. */
function copiedUnder(read: Read, value: object, contract: ErasedContract): unknown {
  return read.copies.get(value)?.get(contract)
}

/** Remembers a copy of a value under a contract. */
function rememberUnder(read: Read, value: object, contract: ErasedContract, copy: unknown): void {
  const copies = read.copies.get(value) ?? new Map<ErasedContract, unknown>()
  copies.set(contract, copy)
  read.copies.set(value, copies)
}

/**
 * Runs the reads of the host's options and ends a failure of the host's own in the library's configuration error.
 *
 * An error the library raised itself about a value it found (its message starts with `[BymaxAuthModule]`) goes out
 * as it is; anything else came from a getter or a Proxy of the host, and is reported without its text and with
 * itself as the cause.
 *
 * @param read - The reads of the options.
 * @returns What `read` returns.
 * @throws `Error` whose message starts with `[BymaxAuthModule]` and whose `cause` is the host's error.
 */
export function readHostOptions<T>(read: () => T): T {
  try {
    return read()
  } catch (error: unknown) {
    throw configurationError(error)
  }
}

/**
 * The same boundary for the factory that returns the options: its failure, the failure of the returned value to
 * resolve (a thenable whose `then` throws) and the reads of it all end in the configuration error.
 *
 * @param read - Calls the factory and awaits what it answers.
 * @returns A holder of what `read` resolves to: a promise resolved with a Proxy would read the Proxy's `then` once more,
 *   outside this boundary, so the value travels in a plain object.
 * @throws `Error` whose message starts with `[BymaxAuthModule]` and whose `cause` is the host's error.
 */
export async function readHostOptionsAsync<T>(
  read: () => Promise<T>
): Promise<{ readonly value: T }> {
  try {
    // No prototype: nothing the root holds can answer for `then` when this resolves, and this is the boot, not a decision to refuse.
    const boxed = { __proto__: null, value: await pinned(read()) }
    return boxed
  } catch (error: unknown) {
    throw configurationError(error)
  }
}

/**
 * Calls the host's options factory inside the same boundary as {@link readHostOptionsAsync}.
 *
 * @param factory - The host's `useFactory`.
 * @param args - What Nest injected into it.
 * @returns A holder of the options the factory answered.
 */
export function callFactory<T>(
  factory: (...args: never[]) => T | Promise<T>,
  args: unknown[]
): Promise<{ readonly value: T }> {
  return readHostOptionsAsync(async () => await pinned(factory(...(args as never[]))))
}

/** Whether the host's object holds the key, the read being inside the boundary of {@link readHostOptions}. */
export function hostHasKey(host: object, key: string): boolean {
  return readHostOptions(() => key in host)
}

/** The library's configuration error for a host failure; the library's own `[BymaxAuthModule]` errors pass through. */
function configurationError(error: unknown): Error {
  if (error instanceof Error && error.message.startsWith('[BymaxAuthModule]')) return error
  return new Error(
    '[BymaxAuthModule] the options could not be read: the factory, a getter or a Proxy of the host threw',
    { cause: error }
  )
}

/**
 * Sets a field on a copy by defining it, never by assigning it: a key named `__proto__` (what `JSON.parse` of user
 * input produces) would swap the prototype, and a name that is a setter on `Object.prototype` would be silently
 * dropped. The caller says whether the field shows in a spread of the copy.
 */
function define(copy: object, key: string, value: unknown, enumerable: boolean): void {
  defineKey(copy, key, { value, enumerable, writable: true, configurable: true })
}

/** The object the host's repository returned behind each copy of it. Filled by the copy itself, which is the only read. */
const ENTITIES = new WeakMap<object, object>()

/** Refuses a container past the cap of one, or a read past the cap of all. */
function follow(read: Read, size: number): void {
  read.nodes -= size
  if (size > MAX_BREADTH || read.nodes < 0)
    throw new Error('the answer holds more than the library follows')
}

/**
 * Whether a value is a date: one by its internal slot, which holds across realms, or a Proxy of the host whose
 * prototype chain holds `Date.prototype`. A Proxy has no slot, so `Date.prototype.getTime.call(proxy)` throws even for
 * a Proxy of a date and cannot tell the two apart; the chain, read through the Proxy, can, and an object that only
 * has methods named like a date's is not taken for one.
 */
function isDateLike(value: object): value is Date {
  return types.isDate(value) || (types.isProxy(value) && value instanceof Date)
}

/** Whether an object is plain: made by an object literal or `Object.create(null)`, in this realm or in another. */
function isPlainObject(value: object): boolean {
  const prototype: unknown = prototypeOf(value)
  return prototype === null || prototypeOf(prototype as object) === null
}

/** A contract that reads a record, a list or a dictionary, as opposed to a plain answer, and one that reads a record. */
type Structured = Exclude<ErasedContract, string>
type RecordContract = Extract<ErasedContract, { fields: unknown }>

/** The reasons a copy refuses an answer. None repeats anything the host answered. */
const WRONG_KIND = 'the answer holds a value that is not the kind its method promises'
const ABSENT = 'the answer lacks a field its method promises'
const NOT_A_TIME = 'the answer holds a date that is not a time'

/** The value itself when it is of the kind, and a refusal when it is not. */
function accept(ok: boolean, value: unknown): unknown {
  if (!ok) throw new Error(WRONG_KIND)
  return value
}

/**
 * Whether a value is an instance of a class of the host (an id type of a database driver): an object that is not plain,
 * not an array and not a wrapper of a primitive, since `new Boolean(false)` is truthy and is no boolean.
 */
function isHostInstance(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !types.isBoxedPrimitive(value) &&
    !isPlainObject(value)
  )
}

/** A real date's time comes from its slot, not from a subclass's `getTime`; a Proxy has no slot. */
function timeOf(date: Date): unknown {
  const real: boolean = types.isDate(date)
  return real ? Date.prototype.getTime.call(date) : date.getTime()
}

/** A copy of a date, read through the object that answers as one; its time has to be a number that is a time. */
function copyDate(value: unknown): Date {
  if (typeof value !== 'object' || value === null || !isDateLike(value)) throw new Error(WRONG_KIND)
  const time: unknown = timeOf(value)
  const copy = new Date(typeof time === 'number' ? time : Number.NaN)
  if (Number.isNaN(copy.getTime())) throw new Error(NOT_A_TIME)
  return copy
}

/** A copy of a list of strings. */
function copyStrings(value: unknown, read: Read): string[] {
  if (!Array.isArray(value)) throw new Error(WRONG_KIND)
  follow(read, value.length)
  const copy: string[] = []
  for (let index = 0; index < value.length; index += 1) {
    const element: unknown = value[index]
    const text = accept(typeof element === 'string', element)
    copy.push(text as string)
  }
  return copy
}

/** The built-in classes whose objects print as what they are (a date, a pattern, a message, a link, a locale); the brand checks do not see a Proxy of one or an object made from its prototype. */
const BUILT_IN_VALUES: readonly (abstract new (...args: never[]) => object)[] = [
  Date,
  RegExp,
  Error,
  DataView,
  URL,
  Intl.Locale,
  Object.getPrototypeOf(Uint8Array) as abstract new (...args: never[]) => object
]

/** Whether `value` is a date, a regular expression, an error or a view of bytes, itself or as a Proxy or a descendant of one. */
function isBuiltInValue(value: object): boolean {
  return (
    types.isDate(value) ||
    types.isRegExp(value) ||
    types.isNativeError(value) ||
    types.isArrayBufferView(value) ||
    BUILT_IN_VALUES.some((kind) => value instanceof kind)
  )
}

/** What an id may not print as: text that names nothing, or the text of a value that was never there. */
const NOT_AN_ID_TEXT: ReadonlySet<string> = new Set(['undefined', 'null'])

/**
 * An id names one row: a non-empty text that is not blank, `undefined` or `null`, a safe integer, or a host object that
 * prints as such a text of its own. What an object prints is not `[object ...]`, which every plain object, Map, Set and
 * Promise shares, and an object that is a date, a regular expression, an error or a buffer prints as what it is, so it is
 * refused; a string the host gave is kept as it is. Kept as that text, read once.
 */
function readId(value: unknown): string {
  if (typeof value === 'number') return accept(Number.isSafeInteger(value), String(value)) as string
  if (typeof value !== 'string' && (!isHostInstance(value) || isBuiltInValue(value as object)))
    throw new Error(WRONG_KIND)
  const text = String(value)
  const printed = typeof value !== 'string'
  const id = accept(
    text.trim() !== '' && !NOT_AN_ID_TEXT.has(text) && !(printed && text.startsWith('[object ')),
    text
  )
  return id as string
}

/**
 * An id, a name or any other string a field only informs with: a string, a finite number, or an instance of a class of
 * the host (an id type of a driver) kept as the host's own object. A function, a symbol, a bigint and the rest are
 * refused.
 */
function readInforming(value: unknown): unknown {
  return accept(typeof value === 'string' || Number.isFinite(value) || isHostInstance(value), value)
}

/**
 * A date a field only informs with: a real date (or a Proxy of one) with a real time is copied; a string or a finite
 * number is kept as it is, which is how a driver without a date transform answers; an instance of another class (a date
 * library's date, an Invalid Date) is kept as the host's own object; anything else is refused. The time is read once.
 */
function readInformingDate(value: unknown): unknown {
  if (typeof value === 'string' || Number.isFinite(value)) return value
  if (!isHostInstance(value)) throw new Error(WRONG_KIND)
  if (!isDateLike(value as object)) return value
  const time: unknown = timeOf(value as Date)
  const copy = new Date(typeof time === 'number' ? time : Number.NaN)
  return Number.isNaN(copy.getTime()) ? value : copy
}

/**
 * How a value is read as each kind a contract can name. A strict kind is exact: a wrapper object is not a boolean, a
 * string is not a number, and a date has a real time. A kind marked `~` only informs: it is lenient about what it
 * takes (see {@link readInforming}).
 */
const READERS = {
  boolean: (value: unknown): unknown => accept(typeof value === 'boolean', value),
  string: (value: unknown): unknown => accept(typeof value === 'string', value),
  tenant: (value: unknown): unknown =>
    accept(typeof value === 'string' && value.trim() !== '', value),
  id: readId,
  number: (value: unknown): unknown => accept(Number.isFinite(value), value),
  date: copyDate,
  strings: copyStrings,
  '~id': readId,
  '~string': readInforming,
  '~date': readInformingDate
} as const

/** The kinds that are read by a reader of their own. */
type ReaderName = keyof typeof READERS

/**
 * The kind a field is read as, whether `null` is promised and whether it may be absent, from its spec. A lenient kind
 * (`~`) accepts absence and `null` whatever the interface says, and then only the values its reader lists.
 */
function parseSpec(spec: string): { base: string; nullable: boolean; optional: boolean } {
  const lenient = spec.startsWith('~')
  const optional = lenient || spec.endsWith('?')
  const rest = spec.endsWith('?') ? spec.slice(0, -1) : spec
  const nullable = lenient || rest.endsWith('|null')
  return {
    base: rest.endsWith('|null') ? rest.slice(0, -'|null'.length) : rest,
    nullable,
    optional
  }
}

/** `null`, when the contract promises it. */
function readNull(nullable: boolean): null {
  if (!nullable) throw new Error(WRONG_KIND)
  return null
}

/** What a method answers that is no record: its kind, or nothing for a method that answers nothing. */
function readScalar(value: unknown, spec: string, run: Read): unknown {
  const { base, nullable } = parseSpec(spec)
  if (base === 'void') return undefined
  return value === null ? readNull(nullable) : READERS[base as ReaderName](value, run)
}

/**
 * Copies the fields of a record that its contract names, each as the kind the contract gives it, and hands the rest
 * of the record on without reading it. A field the contract names is read by name once, so it is found wherever the
 * host keeps it (an own field, a prototype getter, a lazy entity that lists nothing), and it shows in a spread of the
 * copy, except a credential, which shows only if the host's own record showed it. A strict field the interface requires is
 * refused when it is absent: absent would read as the default of its type, and `mfaEnabled` as absent is off. A field
 * the interface allows to be absent may also be `null`, which is how a column that holds nothing arrives from an ORM. Any
 * other own field that holds data is handed on by reference through its descriptor, which evaluates nothing; one that
 * is an accessor is left out, because reading it is what the contract forbids.
 */
function copyRecord(value: object, contract: RecordContract, run: Read): unknown {
  const copy = createObject(null) as Record<string, unknown>
  rememberUnder(run, value, contract, copy)
  ENTITIES.set(copy, value)
  const source = value as Record<string, unknown>
  const keys = Object.keys(value)
  follow(run, keys.length)
  for (const key of keys) {
    if (hasOwn(contract.fields, key)) continue
    const descriptor = getDescriptor(value, key)
    if (descriptor !== undefined && hasOwn(descriptor, 'value'))
      define(copy, key, descriptor.value, true)
  }
  const own = new Set(keys)
  for (const [field, spec] of Object.entries(contract.fields)) {
    const { base, nullable, optional } = parseSpec(spec)
    const held = readOwnOrClass(source, field)
    if (held === undefined) {
      if (optional) continue
      throw new Error(ABSENT)
    }
    const copied =
      held === null
        ? readNull(nullable || optional)
        : base === 'nested'
          ? applyContract(held, contract.nested[field] as Structured, run)
          : READERS[base as ReaderName](held, run)
    define(copy, field, copied, own.has(field) || !CREDENTIAL_FIELDS.has(field))
  }
  return copy
}

/**
 * Copies a dictionary: every own enumerable entry, whatever its key and whether it is a value or an accessor, is read
 * once and must be a finite number that is not negative. An accessor that throws, or an entry of another kind, ends the
 * read; the refusal names no key and repeats nothing the host answered.
 */
function copyEntries(value: object, run: Read): unknown {
  const copy = createObject(null) as Record<string, unknown>
  const source = value as Record<string, unknown>
  const keys = Object.keys(value)
  follow(run, keys.length)
  for (const key of keys) {
    const entry = source[key]
    define(copy, key, accept(Number.isFinite(entry) && (entry as number) >= 0, entry), true)
  }
  return copy
}

/** What the guarded view answers for an object, given the record or list its method promises. */
function applyContract(value: unknown, contract: Structured, run: Read): unknown {
  if (typeof value !== 'object' || value === null) throw new Error(WRONG_KIND)
  const known = copiedUnder(run, value, contract)
  if (known !== undefined) return known
  if ('list' in contract) {
    if (!Array.isArray(value)) throw new Error('the answer is not the list its method promises')
    follow(run, value.length)
    const copy: unknown[] = []
    rememberUnder(run, value, contract, copy)
    for (let index = 0; index < value.length; index += 1)
      copy.push(applyContract(value[index], contract.list as Structured, run))
    return copy
  }
  if (Array.isArray(value)) throw new Error('the answer is not the record its method promises')
  if ('entries' in contract) return copyEntries(value, run)
  return copyRecord(value, contract, run)
}

/** The decoys already built, one per contract. */
const DECOYS = new WeakMap<object, unknown>()

/** The text every text kind accepts: a non-empty string that is not blank, which is what a tenant and an id require. */
const DECOY_TEXT = 'decoy'

/** A value that passes the reader of each kind, for the decoy of a field. The date and the list are only ever copied. */
const DECOY_VALUES: Readonly<Record<ReaderName, unknown>> = {
  // Stryker disable next-line BooleanLiteral: the reader takes either boolean and the copy does the same work for both
  boolean: false,
  string: DECOY_TEXT,
  tenant: DECOY_TEXT,
  id: DECOY_TEXT,
  number: 0,
  date: new Date(0),
  strings: [DECOY_TEXT],
  '~id': DECOY_TEXT,
  '~string': DECOY_TEXT,
  '~date': new Date(0)
}

/**
 * A record that holds every field of a contract, each as a value its reader accepts, a list of one element and a nested
 * record included. Built once per contract. Copying it is the work a found row costs, which a miss repeats and discards.
 */
function decoyOf(contract: Structured): unknown {
  const known = DECOYS.get(contract)
  if (known !== undefined) return known
  let decoy: unknown
  if ('list' in contract) decoy = [decoyOf(contract.list as Structured)]
  else if ('entries' in contract) decoy = {}
  else {
    const record: Record<string, unknown> = {}
    for (const [field, spec] of Object.entries(contract.fields)) {
      const { base } = parseSpec(spec)
      record[field] =
        base === 'nested'
          ? decoyOf(contract.nested[field] as Structured)
          : DECOY_VALUES[base as ReaderName]
    }
    decoy = record
  }
  DECOYS.set(contract, decoy)
  return decoy
}

/** The decoy of every record or list contract of the repositories is built when the module loads, so no miss pays for building one. */
for (const repository of [
  USER_REPOSITORY_CONTRACT,
  PLATFORM_USER_REPOSITORY_CONTRACT,
  API_KEY_REPOSITORY_CONTRACT,
  WORKSPACE_REPOSITORY_CONTRACT,
  MEMBERSHIP_REPOSITORY_CONTRACT,
  WORKSPACE_AUDIT_REPOSITORY_CONTRACT,
  AUTH_EVENT_REPOSITORY_CONTRACT
] as readonly ErasedRepositoryContract[])
  for (const contract of Object.values(repository))
    if (typeof contract !== 'string') decoyOf(contract)

/**
 * Copies what a repository method returned, so a failed read of it ends here.
 *
 * @param record - What the repository returned.
 * @param contract - What the method promises to return, and so what is read from it.
 * @returns A copy of a record or a list, the plain answer when the method answers one, or `null` or `undefined` for a
 *   record that was not found.
 * @throws {@link AuthException} `INTERNAL` whose `cause` is the host's error.
 */
export function copyHostRecord(record: unknown, contract: ErasedContract): unknown {
  try {
    const run: Read = { copies: new WeakMap(), nodes: MAX_NODES }
    if (typeof contract === 'string') return readScalar(record, contract, run)
    // A method that may find nothing answers nothing; any other method owes a record or a list. The copy of a row that
    // was found is work the library does per field, so a miss does the same work on a decoy and answers its own value.
    if ((record === null || record === undefined) && contract.nullable === true) {
      applyContract(decoyOf(contract), contract, run)
      return record
    }
    return applyContract(record, contract, run)
  } catch (error: unknown) {
    throw new AuthException(AUTH_ERROR_CODES.INTERNAL, undefined, { cause: error })
  }
}

/** Whether a failure is a typed error the host chose to throw. The test is itself a read of the host's error. */
function isTypedError(error: unknown): error is HttpException {
  try {
    return error instanceof HttpException
  } catch {
    return false
  }
}

/** The lifecycle hooks of Nest, which the guarded view does not expose: the host's own provider receives them. */
const LIFECYCLE_HOOKS: ReadonlySet<PropertyKey> = new Set([
  'onModuleInit',
  'onApplicationBootstrap',
  'onModuleDestroy',
  'beforeApplicationShutdown',
  'onApplicationShutdown'
])

/**
 * The entity the host's repository returned for a record the guarded view copied, or the value itself when it is
 * not such a record. Code of the host (a callback the library invokes) is handed its own object, so its prototype
 * getters, methods and private fields work, while the library keeps reading the copy.
 *
 * @param record - A record read through a guarded repository, or any other value.
 * @returns The host's own entity, or `record` unchanged.
 */
export function hostEntityOf<T>(record: T): T {
  return typeof record === 'object' && record !== null
    ? ((ENTITIES.get(record) as T | undefined) ?? record)
    : record
}

/**
 * Wraps a repository of the host so that every record it returns is copied once, reading from each answer only the
 * fields its method promises.
 *
 * @param host - The host's repository.
 * @param contract - What each method of the repository promises to return.
 * @returns A repository with the same methods, answering with plain copies.
 */
export function guardRepository<T extends object>(host: T, contract: ErasedRepositoryContract): T {
  // The target is a separate object: a proxy over a frozen host would have to return each own member untouched.
  return new Proxy({} as T, {
    get(_target, key): unknown {
      // Nest calls a lifecycle hook on every provider instance, and this view is a second one over the repository.
      if (LIFECYCLE_HOOKS.has(key)) return undefined
      let member: unknown
      try {
        member = getKey(host, key, host)
      } catch (error: unknown) {
        // Awaiting the view reads `then`, and a symbol is no method name: neither may become a function that never settles.
        if (key === 'then' || typeof key === 'symbol') return undefined
        // The read happens in the service, outside any try, so the failure becomes the rejection of the call.
        return (): Promise<never> =>
          pinned(
            (async (): Promise<never> => {
              throw new AuthException(AUTH_ERROR_CODES.INTERNAL, undefined, { cause: error })
            })()
          )
      }
      if (typeof member !== 'function') return member
      // The caller awaits what comes back, bare, after the last check ran: the promise carries the language's own constructor, so a
      // host that planted accessors while its repository ran is not asked what that `await` yields.
      return (...args: unknown[]): Promise<unknown> =>
        pinned(answerOf(host, member, key, contract, args))
    }
  })
}

/** One call of a method of the host's repository, and the copy of what it answered for the fields the method promises. */
async function answerOf(
  host: object,
  member: unknown,
  key: string | symbol,
  contract: ErasedRepositoryContract,
  args: unknown[]
): Promise<unknown> {
  let answer: unknown
  try {
    answer = await pinned(
      applyFunction(member as (...parameters: unknown[]) => unknown, host, args)
    )
  } catch (error: unknown) {
    // A typed error the host chose to throw (a unique-key conflict it maps to `AuthException`) goes out as it is.
    if (isTypedError(error)) throw error
    throw new AuthException(AUTH_ERROR_CODES.INTERNAL, undefined, { cause: error })
  }
  // A method the interface does not have is not one the library calls: its answer goes out as the host gave it.
  const promised = typeof key === 'string' && hasOwn(contract, key) ? contract[key] : undefined
  const copied = promised === undefined ? answer : copyHostRecord(answer, promised)
  // The copy is read for `then` when it is returned, so the root is checked as the last statement.
  return checked(copied)
}

/**
 * The host's {@link IUserDirectoryRepository} read through the guard: a method that cannot be read ends as
 * `auth.internal`, and an answer is a plain copy.
 *
 * `BymaxAuthAdminModule` already applies it to the directory it reads, so a host needs it only when it reads that
 * repository somewhere else.
 *
 * @param host - The directory repository the host bound.
 * @returns A repository with the same methods, answering with plain copies; a failed read is `auth.internal`.
 */
export function guardUserDirectory(host: IUserDirectoryRepository): IUserDirectoryRepository {
  return guardRepository(host, USER_DIRECTORY_REPOSITORY_CONTRACT)
}

/**
 * The host's {@link IUserRepository} read through the guard, the way the library's own services read it.
 *
 * `BymaxAuthAdminModule` already applies it to the repository it reads, so a host needs it only when it reads that
 * repository somewhere else.
 *
 * @param host - The user repository the host bound.
 * @returns A repository with the same methods, answering with plain copies; a failed read is `auth.internal`.
 */
export function guardUserRepository(host: IUserRepository): IUserRepository {
  return guardRepository(host, USER_REPOSITORY_CONTRACT)
}

/**
 * The host's {@link IWorkspaceRepository} read through the guard: a method that cannot be read ends as
 * `auth.internal`, and an answer is a plain copy.
 *
 * @param host - The workspace repository the host bound.
 * @returns A repository with the same methods, answering with plain copies; a failed read is `auth.internal`.
 */
export function guardWorkspaceRepository(host: IWorkspaceRepository): IWorkspaceRepository {
  return guardRepository(host, WORKSPACE_REPOSITORY_CONTRACT)
}

/**
 * The host's {@link IPlatformUserRepository} read through the guard, the way the library's own services read it.
 *
 * `BymaxAuthAdminModule` already applies it to the platform repository it reads, so a host needs it only when it
 * reads that repository somewhere else.
 *
 * @param host - The platform user repository the host bound.
 * @returns A repository with the same methods, answering with plain copies; a failed read is `auth.internal`.
 */
export function guardPlatformUserRepository(
  host: IPlatformUserRepository
): IPlatformUserRepository {
  return guardRepository(host, PLATFORM_USER_REPOSITORY_CONTRACT)
}

/** The guarded token and the contract of each repository the host may provide, keyed by the host's token. */
const GUARDED_BY_HOST: ReadonlyMap<symbol, readonly [symbol, ErasedRepositoryContract]> = new Map([
  [BYMAX_AUTH_USER_REPOSITORY, [GUARDED_USER_REPOSITORY, USER_REPOSITORY_CONTRACT]],
  [
    BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
    [GUARDED_PLATFORM_USER_REPOSITORY, PLATFORM_USER_REPOSITORY_CONTRACT]
  ],
  [BYMAX_AUTH_API_KEY_REPOSITORY, [GUARDED_API_KEY_REPOSITORY, API_KEY_REPOSITORY_CONTRACT]],
  [BYMAX_AUTH_WORKSPACE_REPOSITORY, [GUARDED_WORKSPACE_REPOSITORY, WORKSPACE_REPOSITORY_CONTRACT]],
  [
    BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
    [GUARDED_MEMBERSHIP_REPOSITORY, MEMBERSHIP_REPOSITORY_CONTRACT]
  ],
  [
    BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY,
    [GUARDED_WORKSPACE_AUDIT_REPOSITORY, WORKSPACE_AUDIT_REPOSITORY_CONTRACT]
  ],
  [BYMAX_AUTH_EVENT_REPOSITORY, [GUARDED_AUTH_EVENT_REPOSITORY, AUTH_EVENT_REPOSITORY_CONTRACT]]
])

/**
 * The provider of the guarded view of one repository: the host's repository, read through the guard, under the
 * internal token the library's services inject.
 *
 * @param host - The token the host provides its repository under.
 * @param guarded - The internal token of the view.
 * @param contract - What each method of the repository promises to return.
 * @returns A provider resolving `guarded` to the guarded view of what `host` resolves to.
 */
export function guardedViewProvider(
  host: symbol,
  guarded: symbol,
  contract: ErasedRepositoryContract
): Provider {
  return {
    provide: guarded,
    useFactory: (repository: object): object => guardRepository(repository, contract),
    inject: [host]
  }
}

/**
 * The host's providers plus the guarded view of each repository among them, under the internal tokens the library's
 * services inject.
 *
 * The host's own providers are left exactly as they are, so the token the module exports still resolves to the
 * host's instance.
 *
 * @param providers - The host's `extraProviders`.
 * @returns The host's providers, then one guarded provider per repository the host supplied.
 */
export function withGuardedViews(providers: Provider[]): Provider[] {
  const views = [...GUARDED_BY_HOST]
    .filter(([host]) =>
      providers.some(
        (provider) =>
          typeof provider !== 'function' && 'provide' in provider && provider.provide === host
      )
    )
    .map(([host, [guarded, contract]]) => guardedViewProvider(host, guarded, contract))
  return [...providers, ...views]
}
