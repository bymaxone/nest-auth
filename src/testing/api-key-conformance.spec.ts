/**
 * @fileoverview The API key kit run against a correct in-memory repository, and against one
 * repository per rule that breaks exactly that rule.
 *
 * @layer Testing
 */

import type {
  ApiKeyListQuery,
  AuthApiKey,
  IApiKeyRepository
} from '../server/interfaces/api-key-repository.interface'
import {
  ListingApiKeyRepository,
  LimitingApiKeyRepository,
  makeRow
} from '../server/services/__tests__/api-key-fixtures'
import {
  ApiKeyCaseSkipped,
  apiKeyConformanceCaseNames,
  apiKeyPortConformanceCases,
  runApiKeyPortConformance
} from './api-key-conformance'

type Create = IApiKeyRepository['create']
type Page = { items: AuthApiKey[]; nextCursor: string | null }

interface Overrides {
  /** What `create` answers, given the row the store kept. */
  stored?: (row: AuthApiKey) => AuthApiKey
  /** What `findById` answers, given the row the store holds. */
  read?: (row: AuthApiKey) => AuthApiKey
  /** What `list` answers, given the correct page, every row the store holds and the query. */
  list?: (page: Page, all: AuthApiKey[], query: ApiKeyListQuery) => Page
  /** Runs against the held row before each write named. */
  beforeWrite?: (row: AuthApiKey, write: 'setExpiry' | 'touchLastUsed' | 'markRevoked') => void
}

/** A correct repository with one behaviour overridden. */
class Broken extends ListingApiKeyRepository {
  constructor(private readonly overrides: Overrides) {
    super()
  }

  override async create(row: Parameters<Create>[0]): Promise<AuthApiKey> {
    const kept = await super.create(row)
    return this.overrides.stored?.(kept) ?? kept
  }

  override async findById(id: string): Promise<AuthApiKey | null> {
    const row = await super.findById(id)
    return row === null ? null : (this.overrides.read?.(row) ?? row)
  }

  override async list(query: ApiKeyListQuery): Promise<Page> {
    const page = await super.list(query)
    return this.overrides.list?.(page, [...this.rows.values()], query) ?? page
  }

  override async setExpiry(id: string, at: Date): Promise<boolean> {
    this.touching(id, 'setExpiry')
    return await super.setExpiry(id, at)
  }

  override async touchLastUsed(entries: ReadonlyArray<{ id: string; at: Date }>): Promise<void> {
    for (const entry of entries) this.touching(entry.id, 'touchLastUsed')
    await super.touchLastUsed(entries)
  }

  override async markRevoked(id: string, at: Date, by?: string): Promise<boolean> {
    this.touching(id, 'markRevoked')
    return await super.markRevoked(id, at, by)
  }

  private touching(id: string, write: 'setExpiry' | 'touchLastUsed' | 'markRevoked'): void {
    const row = this.rows.get(id)
    if (row !== undefined) this.overrides.beforeWrite?.(row, write)
  }
}

const run = async (repo: IApiKeyRepository): ReturnType<typeof runApiKeyPortConformance> =>
  await runApiKeyPortConformance({ keys: repo })

const failing = async (repo: IApiKeyRepository): Promise<string[]> =>
  (await run(repo)).results.filter((r) => r.status === 'failed').map((r) => r.name)

const withoutOwner = ({ tenantId: _t, workspaceId: _w, ...rest }: AuthApiKey): AuthApiKey => rest

/** The correct page plus every held row the predicate names, whatever the query asked. */
const leaking =
  (leaks: (row: AuthApiKey, query: ApiKeyListQuery) => boolean): NonNullable<Overrides['list']> =>
  (page, all, query) => ({
    ...page,
    items: [
      ...page.items,
      ...all.filter((row) => leaks(row, query) && !page.items.some((p) => p.id === row.id))
    ]
  })

describe('API key conformance kit', () => {
  it('passes every case on a correct repository, with requireAll', async () => {
    const report = await runApiKeyPortConformance(
      { keys: new ListingApiKeyRepository(), reset: async () => {} },
      { requireAll: true }
    )
    expect(report.results.filter((r) => r.status !== 'passed')).toEqual([])
    expect(report.results.map((r) => r.name)).toEqual([...apiKeyConformanceCaseNames])
    expect(report).toMatchObject({ passed: apiKeyConformanceCaseNames.length, failed: 0 })
  })

  it('passes a repository that answers null for an absent owner', async () => {
    const repo = new Broken({
      stored: (row) => ({
        ...row,
        tenantId: row.tenantId ?? null,
        workspaceId: row.workspaceId ?? null
      }),
      read: (row) => ({ ...row, tenantId: row.tenantId ?? null })
    })
    expect(await failing(repo)).toEqual([])
  })

  it('passes a repository that pages one row at a time, following the cursor', async () => {
    const repo = new Broken({
      list: (_page, all, query) => {
        const start = query.cursor === undefined ? 0 : Number(query.cursor)
        const hits = all
          .filter((row) => query.tenantId === undefined || row.tenantId === query.tenantId)
          .filter((row) => query.workspaceId === undefined || row.workspaceId === query.workspaceId)
          .filter(
            (row) =>
              query.level === undefined ||
              (typeof row.tenantId === 'string' ? 'tenant' : 'installation') === query.level
          )
        return {
          items: hits.slice(start, start + 1),
          nextCursor: start + 1 < hits.length ? String(start + 1) : null
        }
      }
    })
    expect(await failing(repo)).toEqual([])
  })

  it('passes a repository that lists the rows in the reverse of their creation order', async () => {
    // Every row gets its own creation millisecond, so `(createdAt DESC, id DESC)` answers the
    // newest first on every run, whatever ids the kit drew. A case that compares the ids it
    // listed with the ids it stored, in creation order, cannot pass this by chance.
    let tick = Date.parse('2030-01-01T00:00:00.000Z')
    const repo = new Broken({
      stored: (row) => {
        tick += 1
        row.createdAt = new Date(tick)
        return row
      }
    })
    expect(await failing(repo)).toEqual([])
  })

  it('stores what the cases arrange with: a label and a scope', async () => {
    const repo = new ListingApiKeyRepository()
    await run(repo)
    const rows = [...repo.rows.values()]
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row.label).toBe('conformance')
      expect(row.scopes).toEqual(['conformance'])
    }
  })

  it('calls reset before each case', async () => {
    let resets = 0
    const adapter = {
      keys: new ListingApiKeyRepository(),
      reset: async (): Promise<void> => {
        resets += 1
      }
    }
    await runApiKeyPortConformance(adapter)
    expect(resets).toBe(apiKeyConformanceCaseNames.length)
  })

  it('skips the cases that need list and counts them, and fails them under requireAll', async () => {
    const adapter = { keys: new LimitingApiKeyRepository() }
    const report = await runApiKeyPortConformance(adapter)
    expect(report.failed).toBe(0)
    expect(report.skipped).toBeGreaterThan(0)
    expect(report.passed + report.skipped).toBe(report.results.length)
    expect(report.results.find((r) => r.status === 'skipped')?.error).toBe(
      'needs the optional `list`'
    )
    const strict = await runApiKeyPortConformance(adapter, { requireAll: true })
    expect(strict.skipped).toBe(0)
    expect(strict.failed).toBe(report.skipped)
    expect(strict.results.find((r) => r.status === 'failed')?.error).toBe(
      'the adapter has no `list`, and requireAll is set'
    )
  })

  it('rejects a skipped case with a named ApiKeyCaseSkipped when the case is run directly', async () => {
    const cases = apiKeyPortConformanceCases({ keys: new LimitingApiKeyRepository() })
    const listing = cases.find((c) => c.name === 'owner.list-tenant-filter')
    const error: unknown = await listing?.run().then(
      () => null,
      (e: unknown) => e
    )
    expect(error).toBeInstanceOf(ApiKeyCaseSkipped)
    expect(error).toMatchObject({ name: 'ApiKeyCaseSkipped', message: 'needs the optional `list`' })
  })

  const broken: ReadonlyArray<[string, string, Overrides, RegExp]> = [
    [
      'drops the tenant on create',
      'owner.create-keeps-tenant-and-workspace',
      { stored: withoutOwner },
      /must answer with both/
    ],
    [
      'drops only the workspace on create',
      'owner.create-keeps-tenant-and-workspace',
      { stored: ({ workspaceId: _w, ...rest }) => rest },
      /must answer with both/
    ],
    [
      'drops only the workspace on read',
      'owner.create-keeps-tenant-and-workspace',
      { read: ({ workspaceId: _w, ...rest }) => rest },
      /must answer with both/
    ],
    [
      'gives an unowned key an owner on create',
      'owner.create-without-tenant-is-installation-level',
      { stored: (row) => ({ ...row, tenantId: 'someone' }) },
      /without a tenant must answer without one/
    ],
    [
      'gives an unowned key an owner on read',
      'owner.create-without-tenant-is-installation-level',
      { read: (row) => ({ ...row, tenantId: row.tenantId ?? 'someone' }) },
      /without a tenant must answer without one/
    ],
    [
      'ignores the tenant filter and leaks another tenant',
      'owner.list-tenant-filter',
      {
        list: leaking((row, q) => typeof row.tenantId === 'string' && row.tenantId !== q.tenantId)
      },
      /exactly that tenant's keys/
    ],
    [
      'ignores the tenant filter and leaks installation keys',
      'owner.list-tenant-filter',
      { list: leaking((row) => typeof row.tenantId !== 'string') },
      /exactly that tenant's keys/
    ],
    [
      'returns nothing for a tenant',
      'owner.list-tenant-filter',
      { list: (page) => ({ ...page, items: [] }) },
      /exactly that tenant's keys/
    ],
    [
      'ignores the workspace filter and leaks another workspace',
      'owner.list-workspace-filter',
      { list: leaking((row) => row.workspaceId === 'w2') },
      /only that workspace's keys/
    ],
    [
      'ignores the workspace filter and leaks a key without one',
      'owner.list-workspace-filter',
      { list: leaking((row, q) => row.tenantId === q.tenantId && row.workspaceId == null) },
      /only that workspace's keys/
    ],
    [
      'ignores level installation and leaks tenant keys',
      'owner.list-level-installation',
      { list: leaking((row, q) => q.level === 'installation' && typeof row.tenantId === 'string') },
      /level installation/
    ],
    [
      'answers level installation without the key just stored',
      'owner.list-level-installation',
      {
        list: (page, _all, q) =>
          q.level === 'installation'
            ? { ...page, items: [makeRow({ id: 'someone-else-0000', tenantId: null })] }
            : page
      },
      /level installation/
    ],
    [
      'ignores level tenant and leaks installation keys',
      'owner.list-level-tenant',
      { list: leaking((row, q) => q.level === 'tenant' && typeof row.tenantId !== 'string') },
      /level tenant/
    ],
    [
      'answers level tenant without the key just stored',
      'owner.list-level-tenant',
      {
        list: (page, _all, q) =>
          q.level === 'tenant'
            ? { ...page, items: [makeRow({ id: 'someone-else-0000', tenantId: 'elsewhere' })] }
            : page
      },
      /level tenant/
    ],
    [
      'returns every row whatever the limit',
      'owner.list-page-holds-at-most-limit-rows',
      { list: leaking((row, q) => row.tenantId === q.tenantId) },
      /at most `limit` rows/
    ],
    [
      'clears the owner on setExpiry',
      'owner.later-writes-keep-the-owner',
      {
        beforeWrite: (row, write) => {
          if (write === 'setExpiry') delete row.tenantId
        }
      },
      /leave the tenant and the workspace/
    ],
    [
      'clears the owner on touchLastUsed',
      'owner.later-writes-keep-the-owner',
      {
        beforeWrite: (row, write) => {
          if (write === 'touchLastUsed') delete row.tenantId
        }
      },
      /leave the tenant and the workspace/
    ],
    [
      'clears the owner on markRevoked',
      'owner.later-writes-keep-the-owner',
      {
        beforeWrite: (row, write) => {
          if (write === 'markRevoked') delete row.tenantId
        }
      },
      /leave the tenant and the workspace/
    ],
    [
      'clears only the workspace on a later write',
      'owner.later-writes-keep-the-owner',
      {
        beforeWrite: (row) => {
          delete row.workspaceId
        }
      },
      /leave the tenant and the workspace/
    ]
  ]

  it.each(broken)('fails %s: %s', async (_what, rule, overrides, message) => {
    // The case runs alone, on an empty store, so only the rows it stores itself can show the fault.
    const only = apiKeyPortConformanceCases({ keys: new Broken(overrides) }).find(
      (c) => c.name === rule
    )
    const error: unknown = await only?.run().then(
      () => null,
      (e: unknown) => e
    )
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toMatch(message)
  })

  it('fails when a cursor never ends, after exactly the page bound, instead of hanging', async () => {
    let calls = 0
    const repo = new Broken({
      list: (page) => {
        calls += 1
        return { ...page, nextCursor: 'again' }
      }
    })
    const only = apiKeyPortConformanceCases({ keys: repo }).find(
      (c) => c.name === 'owner.list-tenant-filter'
    )
    await expect(only?.run()).rejects.toThrow('the cursor did not end within 200 pages')
    expect(calls).toBe(200)
  })

  it('reports a non-Error rejection by its text', async () => {
    const repo = new ListingApiKeyRepository()
    repo.failWith = 'plain' as never
    const report = await run(repo)
    expect(report.results[0]).toMatchObject({ status: 'failed', error: 'plain' })
  })
})
