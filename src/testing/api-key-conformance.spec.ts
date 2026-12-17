/**
 * @fileoverview The API key kit run against a correct in-memory repository, and against one
 * repository per rule that breaks exactly that rule.
 *
 * @layer Testing
 */

import {
  ListingApiKeyRepository,
  LimitingApiKeyRepository
} from '../server/services/__tests__/api-key-fixtures'
import type {
  ApiKeyListQuery,
  AuthApiKey,
  IApiKeyRepository
} from '../server/interfaces/api-key-repository.interface'
import {
  ApiKeyCaseSkipped,
  apiKeyConformanceCaseNames,
  apiKeyPortConformanceCases,
  runApiKeyPortConformance
} from './api-key-conformance'

type Create = IApiKeyRepository['create']
type Page = { items: AuthApiKey[]; nextCursor: string | null }

/** A correct repository with one behaviour overridden. */
class Broken extends ListingApiKeyRepository {
  constructor(
    private readonly overrides: {
      create?: (row: Parameters<Create>[0]) => Parameters<Create>[0]
      stored?: (row: AuthApiKey) => AuthApiKey
      list?: (query: ApiKeyListQuery, page: Page, all: AuthApiKey[]) => Page
      setExpiry?: (row: AuthApiKey) => void
    }
  ) {
    super()
  }

  override async create(row: Parameters<Create>[0]): Promise<AuthApiKey> {
    const stored = await super.create(this.overrides.create?.(row) ?? row)
    const out = this.overrides.stored?.(stored) ?? stored
    this.rows.set(out.id, out)
    return out
  }

  override async list(query: ApiKeyListQuery): Promise<Page> {
    const page = await super.list(query)
    return this.overrides.list?.(query, page, [...this.rows.values()]) ?? page
  }

  override async setExpiry(id: string, at: Date): Promise<boolean> {
    const row = this.rows.get(id)
    if (row !== undefined) this.overrides.setExpiry?.(row)
    return await super.setExpiry(id, at)
  }
}

const failing = async (repo: IApiKeyRepository): Promise<string[]> =>
  (await runApiKeyPortConformance({ keys: repo })).results
    .filter((r) => r.status === 'failed')
    .map((r) => r.name)

const withoutOwner = ({ tenantId: _t, workspaceId: _w, ...rest }: AuthApiKey): AuthApiKey => rest

describe('API key conformance kit', () => {
  it('passes every case on a correct repository, with requireAll', async () => {
    const report = await runApiKeyPortConformance(
      { keys: new ListingApiKeyRepository(), reset: async () => {} },
      { requireAll: true }
    )
    expect(report.results.filter((r) => r.status !== 'passed')).toEqual([])
    expect(report.results.map((r) => r.name)).toEqual([...apiKeyConformanceCaseNames])
  })

  it('calls reset before each case', async () => {
    let resets = 0
    const adapter = {
      keys: new ListingApiKeyRepository(),
      reset: async () => {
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
    const strict = await runApiKeyPortConformance(adapter, { requireAll: true })
    expect(strict.skipped).toBe(0)
    expect(strict.failed).toBe(report.skipped)
  })

  it('rejects a skipped case with ApiKeyCaseSkipped when the case is run directly', async () => {
    const cases = apiKeyPortConformanceCases({ keys: new LimitingApiKeyRepository() })
    const listing = cases.find((c) => c.name === 'owner.list-tenant-filter')
    await expect(listing?.run()).rejects.toBeInstanceOf(ApiKeyCaseSkipped)
  })

  it('fails the create rule for an adapter that drops the tenant on create', async () => {
    const repo = new Broken({ stored: (row) => withoutOwner(row) })
    expect(await failing(repo)).toContain('owner.create-keeps-tenant-and-workspace')
  })

  it('fails the installation rule for an adapter that gives an unowned key an owner', async () => {
    const repo = new Broken({ stored: (row) => ({ ...row, tenantId: 'someone' }) })
    expect(await failing(repo)).toContain('owner.create-without-tenant-is-installation-level')
  })

  it('fails the tenant filter for an adapter that ignores it', async () => {
    const repo = new Broken({
      list: (query, page, all) => ({
        ...page,
        items: [...(query.tenantId === undefined ? [] : all)]
      })
    })
    expect(await failing(repo)).toContain('owner.list-tenant-filter')
  })

  it('fails the workspace filter for an adapter that ignores it', async () => {
    const repo = new Broken({
      list: (query, page, all) =>
        query.workspaceId === undefined
          ? page
          : { ...page, items: all.filter((r) => r.tenantId === query.tenantId) }
    })
    expect(await failing(repo)).toContain('owner.list-workspace-filter')
  })

  it('fails the level rules for an adapter that ignores level', async () => {
    const repo = new Broken({
      list: (query, page, all) => (query.level === undefined ? page : { ...page, items: all })
    })
    const failed = await failing(repo)
    expect(failed).toContain('owner.list-level-installation')
    expect(failed).toContain('owner.list-level-tenant')
  })

  it('fails the limit rule for an adapter that returns more rows than the limit', async () => {
    const repo = new Broken({
      list: (query, page, all) => ({
        ...page,
        items: all.filter((r) => r.tenantId === query.tenantId)
      })
    })
    expect(await failing(repo)).toContain('owner.list-page-holds-at-most-limit-rows')
  })

  it('fails the immutability rule for an adapter whose write clears the owner', async () => {
    const repo = new Broken({
      setExpiry: (row) => {
        delete row.tenantId
      }
    })
    expect(await failing(repo)).toContain('owner.later-writes-keep-the-owner')
  })

  it('fails when a cursor never ends instead of hanging', async () => {
    const repo = new Broken({ list: (_query, page) => ({ ...page, nextCursor: 'again' }) })
    const failed = await runApiKeyPortConformance({ keys: repo })
    expect(failed.results.find((r) => r.name === 'owner.list-tenant-filter')?.error).toMatch(
      /did not end/
    )
  })

  it('reports a non-Error rejection by its text', async () => {
    const repo = new ListingApiKeyRepository()
    repo.failWith = 'plain' as never
    const report = await runApiKeyPortConformance({ keys: repo })
    expect(report.results[0]).toMatchObject({ status: 'failed', error: 'plain' })
  })
})
