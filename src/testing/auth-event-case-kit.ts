/**
 * @fileoverview What every authentication event conformance case is written with: the skip signal, the
 * assertion, and the kit that arranges events through the adapter inside a window and a tenant of the
 * case's own.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'

import type {
  AuthEventRecord,
  IAuthEventRepository,
  ListAuthEventsParams
} from '../server/interfaces/auth-event-repository.interface'
import type { AuthEventPortAdapter } from './auth-event-conformance.types'

/** The upper bound on the pages one read follows, so a store whose cursor never ends fails instead of hanging. */
const MAX_PAGES = 200

/** One day, in milliseconds. */
const DAY_MS = 86_400_000

/**
 * Thrown by a case that needs a hook the adapter does not provide, while `requireAll` is off.
 * `runAuthEventPortConformance` reports it as skipped.
 */
export class AuthEventCaseSkipped extends Error {
  /** @param hook - The optional hook the case needs. */
  constructor(hook: string) {
    super(`needs the optional \`${hook}\``)
    this.name = 'AuthEventCaseSkipped'
  }
}

/** Rejects with a message naming the rule when the condition does not hold. */
export function expectThat(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

/** How a started operation ended. */
type Outcome<T> = { ok: true; value: T } | { ok: false; error: unknown }

/** Waits for the operation and reports how it ended, so a late rejection is never left unhandled. */
async function settle<T>(operation: Promise<T>): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await operation }
  } catch (error) {
    return { ok: false, error }
  }
}

/**
 * Waits for operations that are already running, one after the other, and rethrows the first failure.
 * All are started before the first is awaited, which is what makes them race. The kit reads no static of
 * the global `Promise`, which a test runner may have replaced.
 *
 * @param started - The running operations.
 * @returns Their values, in the order given.
 */
export async function together<T>(started: readonly Promise<T>[]): Promise<T[]> {
  const settled = started.map(settle)
  const values: T[] = []
  let failure: Outcome<T> | undefined
  for (const outcome of settled) {
    const done = await outcome
    if (done.ok) values.push(done.value)
    else failure ??= done
  }
  if (failure !== undefined && !failure.ok) throw failure.error
  return values
}

/** The filters of a read of the case's window: every list parameter but the paging ones. */
export type ReadQuery = Partial<Omit<ListAuthEventsParams, 'cursor'>>

/** One page, as the port returns it. */
type Page = Awaited<ReturnType<IAuthEventRepository['list']>>

/** What a case arranges with and asserts through. */
export interface AuthEventKit {
  /** The adapter under test. */
  adapter: AuthEventPortAdapter
  /** The port under test. */
  repository: IAuthEventRepository
  /** A tenant id no other case uses. */
  own: string
  /** The window of the case: one random day between 2001 and 2019. */
  window: { from: string; to: string }
  /**
   * A random whole second of the day and the window of the ten milliseconds from it. A read of the platform plane
   * over the whole day can meet the rows of another case; a read of this window cannot, to within
   * the chance that two cases pick the same second.
   */
  spot: () => { at: number; window: { from: string; to: string } }
  /** The instant `offsetMs` after the start of the window. */
  instant: (offsetMs: number) => string
  /** A fresh tenant id, for a case that needs several. */
  tenant: () => string
  /** A record inside the window, a second after the last one, of the case's own tenant unless `over` says otherwise. */
  event: (over?: Partial<AuthEventRecord>) => AuthEventRecord
  /** Appends a record built by `event` and returns it. */
  put: (over?: Partial<AuthEventRecord>) => Promise<AuthEventRecord>
  /** Every page a read of the window returns, following the cursor to the end. */
  pages: (query?: ReadQuery) => Promise<Page[]>
  /** Every row a read of the window returns, following the cursor to the end. */
  read: (query?: ReadQuery) => Promise<AuthEventRecord[]>
  /** The adapter's `reset`, or the skip, or the failure under `requireAll`. */
  resetter: () => () => Promise<void>
}

/** A case of the kit. */
export type AuthEventKitCase = { name: string; run: (kit: AuthEventKit) => Promise<void> }

/** Names a case. Declared by a helper so each case body is typed by it. */
export const defineCase = (
  name: string,
  run: (kit: AuthEventKit) => Promise<void>
): AuthEventKitCase => ({ name, run })

/** The ids of rows, sorted. */
export const sortedIds = (rows: readonly { id: string }[]): string[] =>
  rows.map((row) => row.id).sort()

/** Asserts that `rows` hold exactly the `expected` records, in any order. */
export function expectRows(
  rows: readonly { id: string }[],
  expected: readonly { id: string }[],
  message: string
): void {
  const got = sortedIds(rows)
  const want = sortedIds(expected)
  expectThat(
    got.length === want.length && got.every((id, at) => id === want[at]),
    `${message}: expected ${want.length} rows, got ${got.length}`
  )
}

/** Asserts that `rows` are the `expected` records in that order, naming the first place they differ. */
export function expectOrder(
  rows: readonly { id: string }[],
  expected: readonly { id: string }[],
  message: string
): void {
  const at = rows.findIndex((row, index) => row.id !== expected[index]?.id)
  expectThat(
    rows.length === expected.length && at === -1,
    `${message}: expected ${expected.length} rows in order, got ${rows.length}` +
      (at === -1 ? '' : `, the first difference at ${at}`)
  )
}

/** A value as a failure message shows it: JSON, cut at 60 characters with its length. */
function shown(value: unknown): string {
  const json = JSON.stringify(value)
  return json.length <= 60 ? json : `${json.slice(0, 60)}... (${json.length} characters)`
}

/** Asserts that the named fields of `got` are what was `sent`; every field when none are named. */
export function expectSameRecord(
  got: AuthEventRecord,
  sent: AuthEventRecord,
  fields: readonly (keyof AuthEventRecord)[] = Object.keys(sent) as (keyof AuthEventRecord)[]
): void {
  for (const key of fields) {
    expectThat(
      got[key] === sent[key],
      `${key} came back as ${shown(got[key])}, stored as ${shown(sent[key])}`
    )
  }
}

/** The row with `id`, or a failure naming `what` when the read does not hold it. */
export function rowOf(rows: readonly AuthEventRecord[], id: string, what: string): AuthEventRecord {
  const found = rows.find((row) => row.id === id)
  expectThat(found !== undefined, `${what} must be returned`)
  return found
}

/** Follows the cursor of `read` to the end. */
async function collectPages(read: (cursor: string | undefined) => Promise<Page>): Promise<Page[]> {
  const pages: Page[] = []
  let cursor: string | undefined
  for (let count = 0; count < MAX_PAGES; count += 1) {
    const answer = await read(cursor)
    pages.push(answer)
    if (answer.nextCursor === null) return pages
    cursor = answer.nextCursor
  }
  throw new Error(`the cursor did not end within ${MAX_PAGES} pages`)
}

/** A day between 2001 and 2019, as the instant it starts at. */
function randomDay(): number {
  const year = 2001 + Math.floor(Math.random() * 19)
  return Date.UTC(year, Math.floor(Math.random() * 12), 1 + Math.floor(Math.random() * 28))
}

/** A record of `own`, or of the tenant `over` names, at `at`, with every field filled. */
function defaultEvent(own: string, at: string, over: Partial<AuthEventRecord>): AuthEventRecord {
  const tenantId = over.tenantId ?? own
  return {
    id: randomUUID(),
    at,
    type: 'login',
    plane: tenantId === '' ? 'platform' : 'dashboard',
    tenantId,
    userId: randomUUID(),
    email: `${randomUUID()}@conformance.test`,
    reason: null,
    ip: '203.0.113.7',
    userAgent: 'conformance-agent',
    sessionFamily: randomUUID(),
    via: 'password',
    ...over
  }
}

/** Builds the kit of one case over the adapter. */
export function makeAuthEventKit(adapter: AuthEventPortAdapter, requireAll: boolean): AuthEventKit {
  const { repository } = adapter
  const start = randomDay()
  const instant = (offsetMs: number): string => new Date(start + offsetMs).toISOString()
  const window = { from: instant(0), to: instant(DAY_MS) }
  const own = `tenant-${randomUUID()}`
  let sequence = 0
  const event: AuthEventKit['event'] = (over = {}) => {
    sequence += 1
    return defaultEvent(own, instant(sequence * 1000), over)
  }
  const pages: AuthEventKit['pages'] = async (query = {}) =>
    await collectPages(
      async (cursor) =>
        await repository.list({
          ...window,
          limit: 100,
          ...query,
          ...(cursor === undefined ? {} : { cursor })
        })
    )
  return {
    adapter,
    repository,
    own,
    window,
    spot: (): { at: number; window: { from: string; to: string } } => {
      const at = 1000 * (1 + Math.floor(Math.random() * (DAY_MS / 1000 - 2)))
      return { at, window: { from: instant(at), to: instant(at + 10) } }
    },
    instant,
    tenant: () => `tenant-${randomUUID()}`,
    event,
    put: async (over): Promise<AuthEventRecord> => {
      const record = event(over)
      await repository.append(record)
      return record
    },
    pages,
    read: async (query) => (await pages(query)).flatMap((page) => page.items),
    resetter: (): (() => Promise<void>) => {
      if (adapter.reset !== undefined) return adapter.reset
      if (requireAll) throw new Error('the adapter has no `reset`, and requireAll is set')
      throw new AuthEventCaseSkipped('reset')
    }
  }
}
