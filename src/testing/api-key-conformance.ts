/**
 * @fileoverview Runs the owner rules of the API key port against any adapter a host writes: a key
 * stored with a tenant and a workspace reads back with them, a key stored without one is
 * installation-level, the owner filters of `list` select exactly what they name, a page never
 * holds more rows than its limit, and nothing a later write does moves an owner.
 *
 * The rules are the ones the key service builds tenant isolation on, and an adapter that breaks one
 * breaks the isolation without any error.
 *
 * @layer Testing
 */

import { randomBytes, randomUUID } from 'node:crypto'

import type {
  ApiKeyListQuery,
  AuthApiKey,
  IApiKeyRepository
} from '../server/interfaces/api-key-repository.interface'

/** The adapter a host hands to the kit: its key repository, and optionally a way to empty the store. */
export interface ApiKeyPortAdapter {
  /** The key port under test. */
  keys: IApiKeyRepository
  /**
   * Optional: empties the store. Called before each case. Every case uses fresh tenant and key ids,
   * so a host may leave it out and run the kit on a database that already holds rows.
   */
  reset?: () => Promise<void>
}

/** Options of a run. */
export interface ApiKeyConformanceOptions {
  /** Turn a case that needs the optional `list` into a failure instead of a skip. Defaults to `false`. */
  requireAll?: boolean
}

/** How one case ended. */
export type ApiKeyCaseStatus = 'passed' | 'failed' | 'skipped'

/** The outcome of one case. */
export interface ApiKeyCaseResult {
  /** The rule id, for example `owner.list-tenant-filter`. */
  name: string
  /** How the case ended. */
  status: ApiKeyCaseStatus
  /** The failure or the reason for the skip. */
  error?: string
}

/** The report of a run. */
export interface ApiKeyConformanceReport {
  /** One result per case, in order. */
  results: ApiKeyCaseResult[]
  /** How many cases passed. */
  passed: number
  /** How many cases failed. */
  failed: number
  /** How many cases were skipped because the adapter has no `list`. */
  skipped: number
}

/** One case, to run under the caller's own test runner. */
export interface ApiKeyConformanceCase {
  /** The rule id. */
  name: string
  /** Runs the case. Rejects when the rule is broken, and with an {@link ApiKeyCaseSkipped} when `list` is missing. */
  run: () => Promise<void>
}

/** Thrown by a case that needs the optional `list` while `requireAll` is off. */
export class ApiKeyCaseSkipped extends Error {
  constructor() {
    super('needs the optional `list`')
    this.name = 'ApiKeyCaseSkipped'
  }
}

/** The upper bound on the pages one collection follows, so an adapter whose cursor never ends fails instead of hanging. */
const MAX_PAGES = 200

/** The page size the limit rule asks for. */
const PAGE_LIMIT = 2

type Owner = { tenantId?: string; workspaceId?: string }

/** What a case arranges with and asserts through. */
interface Kit {
  keys: IApiKeyRepository
  /** Stores a fresh key owned as given and returns the row the port answered. */
  store(owner: Owner): Promise<AuthApiKey>
  /** A tenant id no other case and no earlier run has used. */
  freshTenant(): string
  /** Every row a query returns, following the cursor to the end. */
  collect(query: Partial<ApiKeyListQuery>): Promise<AuthApiKey[]>
  /** The optional `list`, or the skip. */
  list(): NonNullable<IApiKeyRepository['list']>
}

type KitCase = { name: string; run: (kit: Kit) => Promise<void> }

/** Rejects with a message naming the rule when the condition does not hold. */
function expectThat(condition: boolean, message: string): void {
  if (!condition) throw new Error(message)
}

const isInstallation = (row: AuthApiKey): boolean =>
  row.tenantId === undefined || row.tenantId === null

const ids = (rows: readonly AuthApiKey[]): string[] => rows.map((row) => row.id).sort()

function makeKit(adapter: ApiKeyPortAdapter, requireAll: boolean): Kit {
  const { keys } = adapter
  const store = async (owner: Owner): Promise<AuthApiKey> =>
    await keys.create({
      id: randomUUID(),
      label: 'conformance',
      digest: randomBytes(32).toString('hex'),
      scopes: ['conformance'],
      createdAt: new Date(),
      expiresAt: null,
      ...owner
    })
  const list = (): NonNullable<IApiKeyRepository['list']> => {
    if (keys.list === undefined) {
      if (requireAll) throw new Error('the adapter has no `list`, and requireAll is set')
      throw new ApiKeyCaseSkipped()
    }
    return keys.list.bind(keys)
  }
  const collect = async (query: Partial<ApiKeyListQuery>): Promise<AuthApiKey[]> => {
    const page = list()
    const rows: AuthApiKey[] = []
    let cursor: string | undefined
    for (let pages = 0; pages < MAX_PAGES; pages += 1) {
      const answer = await page({
        state: 'all',
        now: new Date(),
        limit: 100,
        ...query,
        ...(cursor === undefined ? {} : { cursor })
      })
      rows.push(...answer.items)
      if (answer.nextCursor === null) return rows
      cursor = answer.nextCursor
    }
    throw new Error(`the cursor did not end within ${MAX_PAGES} pages`)
  }
  return { keys, store, freshTenant: () => `conformance-${randomUUID()}`, collect, list }
}

const CASES: KitCase[] = [
  {
    name: 'owner.create-keeps-tenant-and-workspace',
    run: async (kit): Promise<void> => {
      const tenantId = kit.freshTenant()
      const stored = await kit.store({ tenantId, workspaceId: 'w1' })
      const read = await kit.keys.findById(stored.id)
      for (const row of [stored, read]) {
        expectThat(
          row?.tenantId === tenantId && row.workspaceId === 'w1',
          'a key stored with a tenant and a workspace must answer with both, from create and from findById'
        )
      }
    }
  },
  {
    name: 'owner.create-without-tenant-is-installation-level',
    run: async (kit): Promise<void> => {
      const stored = await kit.store({})
      const read = await kit.keys.findById(stored.id)
      expectThat(
        isInstallation(stored) && read !== null && isInstallation(read),
        "a key stored without a tenant must answer without one: undefined or null, never another key's owner"
      )
    }
  },
  {
    name: 'owner.list-tenant-filter',
    run: async (kit): Promise<void> => {
      const [a, b] = [kit.freshTenant(), kit.freshTenant()]
      const mine = [await kit.store({ tenantId: a }), await kit.store({ tenantId: a })]
      await kit.store({ tenantId: b })
      await kit.store({})
      const found = await kit.collect({ tenantId: a })
      expectThat(
        ids(found).join() === ids(mine).join(),
        "list with a tenantId must return exactly that tenant's keys: none of another tenant's and no installation key"
      )
    }
  },
  {
    name: 'owner.list-workspace-filter',
    run: async (kit): Promise<void> => {
      const tenantId = kit.freshTenant()
      const inW1 = await kit.store({ tenantId, workspaceId: 'w1' })
      await kit.store({ tenantId, workspaceId: 'w2' })
      await kit.store({ tenantId })
      const found = await kit.collect({ tenantId, workspaceId: 'w1' })
      expectThat(
        ids(found).join() === inW1.id,
        "list with a tenantId and a workspaceId must return only that workspace's keys"
      )
    }
  },
  {
    name: 'owner.list-level-installation',
    run: async (kit): Promise<void> => {
      const own = await kit.store({})
      await kit.store({ tenantId: kit.freshTenant() })
      const found = await kit.collect({ level: 'installation' })
      expectThat(
        found.every(isInstallation) && found.some((row) => row.id === own.id),
        'list with level installation must return every key without a tenant, and none with one'
      )
    }
  },
  {
    name: 'owner.list-level-tenant',
    run: async (kit): Promise<void> => {
      const own = await kit.store({ tenantId: kit.freshTenant() })
      await kit.store({})
      const found = await kit.collect({ level: 'tenant' })
      expectThat(
        found.every((row) => !isInstallation(row)) && found.some((row) => row.id === own.id),
        'list with level tenant must return every key with a tenant, and none without one'
      )
    }
  },
  {
    name: 'owner.list-page-holds-at-most-limit-rows',
    run: async (kit): Promise<void> => {
      const tenantId = kit.freshTenant()
      const spread = Array.from({ length: PAGE_LIMIT + 1 }, (_, n) => String(n))
      for (const workspaceId of spread) await kit.store({ tenantId, workspaceId })
      const answer = await kit.list()({
        state: 'all',
        now: new Date(),
        limit: PAGE_LIMIT,
        tenantId
      })
      expectThat(
        answer.items.length <= PAGE_LIMIT,
        "a page must hold at most `limit` rows: the service drops the rest and the cursor stays the adapter's"
      )
    }
  },
  {
    name: 'owner.later-writes-keep-the-owner',
    run: async (kit): Promise<void> => {
      const tenantId = kit.freshTenant()
      const stored = await kit.store({ tenantId, workspaceId: 'w1' })
      await kit.keys.setExpiry(stored.id, new Date())
      await kit.keys.touchLastUsed([{ id: stored.id, at: new Date() }])
      await kit.keys.markRevoked(stored.id, new Date())
      const read = await kit.keys.findById(stored.id)
      expectThat(
        read?.tenantId === tenantId && read.workspaceId === 'w1',
        'setExpiry, touchLastUsed and markRevoked must leave the tenant and the workspace as they were'
      )
    }
  }
]

/** The rule ids the kit checks, in run order. */
export const apiKeyConformanceCaseNames: readonly string[] = CASES.map((c) => c.name)

/**
 * The cases of the kit, one per rule, to register under the caller's own test runner.
 *
 * @param adapter - The key port under test.
 * @param options - `requireAll` turns a skipped case into a failure.
 * @returns The cases, in order.
 * @example
 * for (const c of apiKeyPortConformanceCases(adapter)) it(c.name, c.run)
 */
export function apiKeyPortConformanceCases(
  adapter: ApiKeyPortAdapter,
  options: ApiKeyConformanceOptions = {}
): ApiKeyConformanceCase[] {
  const requireAll = options.requireAll === true
  return CASES.map((c) => ({
    name: c.name,
    run: async (): Promise<void> => {
      await adapter.reset?.()
      await c.run(makeKit(adapter, requireAll))
    }
  }))
}

/** Runs one case and describes how it ended. */
async function runOne(c: ApiKeyConformanceCase): Promise<ApiKeyCaseResult> {
  try {
    await c.run()
    return { name: c.name, status: 'passed' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return {
      name: c.name,
      status: error instanceof ApiKeyCaseSkipped ? 'skipped' : 'failed',
      error: message
    }
  }
}

/**
 * Runs every rule against the adapter and reports how each case ended. It never throws for a broken
 * rule; read `failed` and `skipped` on the report.
 *
 * @param adapter - The key port under test.
 * @param options - `requireAll` turns a skipped case into a failure.
 * @returns The report: one result per case and the three counts.
 * @example
 * const report = await runApiKeyPortConformance({ keys: repository }, { requireAll: true })
 * if (report.failed > 0) throw new Error(JSON.stringify(report.results))
 */
export async function runApiKeyPortConformance(
  adapter: ApiKeyPortAdapter,
  options: ApiKeyConformanceOptions = {}
): Promise<ApiKeyConformanceReport> {
  const results: ApiKeyCaseResult[] = []
  for (const c of apiKeyPortConformanceCases(adapter, options)) results.push(await runOne(c))
  const count = (status: ApiKeyCaseStatus): number =>
    results.filter((r) => r.status === status).length
  return { results, passed: count('passed'), failed: count('failed'), skipped: count('skipped') }
}
