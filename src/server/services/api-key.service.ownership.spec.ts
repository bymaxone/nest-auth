/**
 * @fileoverview Ownership on the read side of the key service: a key without a tenant is
 * installation-level, the operator surface filters by owner, and `forTenant` reads and lists only
 * its tenant's keys while every other key answers as one that does not exist. The write side is in
 * `api-key.service.tenant-writes.spec.ts`.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { AuthApiKey, ApiKeyListQuery } from '../interfaces/api-key-repository.interface'
import { ApiKeyService } from './api-key.service'
import {
  FakeClock,
  ListingApiKeyRepository,
  MemoryApiKeyRepository,
  NOW,
  makeOptions,
  makeRow
} from './__tests__/api-key-fixtures'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const DAY = 86_400_000
const at = (n: number): Date => new Date(NOW.getTime() - n * DAY)

const INSTALLATION = makeRow({ id: id(1), createdAt: at(5) })
const NULL_OWNER = makeRow({ id: id(2), createdAt: at(4), tenantId: null, workspaceId: null })
const OF_A = makeRow({ id: id(3), createdAt: at(3), tenantId: 'a', workspaceId: 'w1' })
const OF_A_OTHER_WORKSPACE = makeRow({
  id: id(4),
  createdAt: at(2),
  tenantId: 'a',
  workspaceId: 'w2'
})
const OF_B = makeRow({ id: id(5), createdAt: at(1), tenantId: 'b' })
const ALL = [INSTALLATION, NULL_OWNER, OF_A, OF_A_OTHER_WORKSPACE, OF_B]

/** A repository that answers every list with the same rows, whatever it is asked: a store that ignores the owner filters. */
class IgnoringFiltersRepository extends ListingApiKeyRepository {
  override async list(
    query: ApiKeyListQuery
  ): Promise<{ items: AuthApiKey[]; nextCursor: string | null }> {
    this.enter('list')
    this.queries.push(query)
    return { items: [...this.rows.values()], nextCursor: 'cursor-1' }
  }
}

function build(repo = new ListingApiKeyRepository(ALL.map((row) => ({ ...row })))): {
  service: ApiKeyService
  repo: ListingApiKeyRepository
} {
  return {
    service: new ApiKeyService(repo, new FakeClock(), makeOptions(), hooksRefOf(null)),
    repo
  }
}

async function refusal(promise: Promise<unknown>): Promise<AuthException> {
  const error: unknown = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(AuthException)
  return error as AuthException
}

/** The status and the whole body of a refusal: what a caller can tell two refusals apart by. */
function shape(error: AuthException): { status: number; body: unknown } {
  return { status: error.getStatus(), body: error.getResponse() }
}

const ids = (items: ReadonlyArray<{ id: string }>): string[] => items.map((item) => item.id)

describe('ApiKeyService owner fields on the operator surface', () => {
  it('lists keys of every owner, newest first, with the owner fields on each summary', async () => {
    const { service } = build()
    const page = await service.list({ state: 'all' })
    expect(ids(page.items)).toEqual([id(5), id(4), id(3), id(2), id(1)])
    expect(page.items.find((k) => k.id === id(3))).toMatchObject({
      tenantId: 'a',
      workspaceId: 'w1'
    })
  })

  it('treats a key without a tenant, with a null tenant or with no owner column as installation-level', async () => {
    const { service, repo } = build()
    const page = await service.list({ level: 'installation' })
    expect(ids(page.items)).toEqual([id(2), id(1)])
    expect(repo.queries.at(-1)).toMatchObject({ level: 'installation' })
  })

  it('lists only tenant-level keys for level tenant', async () => {
    const { service } = build()
    const page = await service.list({ level: 'tenant' })
    expect(ids(page.items)).toEqual([id(5), id(4), id(3)])
  })

  it('filters by tenant and by workspace and passes both filters to the repository', async () => {
    const { service, repo } = build()
    const byTenant = await service.list({ tenantId: 'a' })
    expect(ids(byTenant.items)).toEqual([id(4), id(3)])
    expect(repo.queries.at(-1)).toMatchObject({ tenantId: 'a' })
    const byWorkspace = await service.list({ tenantId: 'a', workspaceId: 'w2' })
    expect(ids(byWorkspace.items)).toEqual([id(4)])
    expect(repo.queries.at(-1)).toMatchObject({ tenantId: 'a', workspaceId: 'w2' })
  })

  it('combines filters, so a level that excludes the tenant leaves nothing', async () => {
    const { service } = build()
    const page = await service.list({ level: 'installation', tenantId: 'a' })
    expect(page.items).toEqual([])
  })

  it('drops rows that do not match the owner filters when the repository ignores them', async () => {
    const { service } = build(new IgnoringFiltersRepository(ALL.map((row) => ({ ...row }))))
    expect(ids((await service.list({ tenantId: 'a', state: 'all' })).items)).toEqual([id(3), id(4)])
    expect(ids((await service.list({ level: 'installation', state: 'all' })).items)).toEqual([
      id(1),
      id(2)
    ])
    expect(ids((await service.list({ workspaceId: 'w1', state: 'all' })).items)).toEqual([id(3)])
  })

  it.each([
    ['level', { level: 'owner' }],
    ['level', { level: 1 }],
    ['tenantId', { tenantId: '' }],
    ['tenantId', { tenantId: 7 }],
    ['tenantId', { tenantId: 'x'.repeat(129) }],
    ['workspaceId', { workspaceId: '' }],
    ['workspaceId', { workspaceId: 'x'.repeat(129) }]
  ])('refuses a bad %s filter with auth.validation', async (field, params) => {
    const { service, repo } = build()
    const error = await refusal(service.list(params as never))
    expect(error.getResponse()).toMatchObject({
      error: { code: AUTH_ERROR_CODES.VALIDATION, details: [{ field: field }] }
    })
    if (field === 'level')
      expect(error.getResponse()).toMatchObject({
        error: { details: [{ message: 'level must be installation or tenant' }] }
      })
    expect(repo.calls).toEqual([])
  })

  it('reads a key of any owner through get', async () => {
    const { service } = build()
    expect(await service.get(id(5))).toMatchObject({ id: id(5), tenantId: 'b' })
    expect(await service.get(id(1))).toMatchObject({ id: id(1) })
  })
})

describe('ApiKeyService.forTenant', () => {
  it('does no I/O and reads nothing until a method is called', () => {
    const { service, repo } = build()
    service.forTenant('a')
    expect(repo.calls).toEqual([])
  })

  it.each([[''], ['   '], ['a\nb'], ['x'.repeat(129)], [7], [null], [undefined]])(
    'refuses the tenant id %p with auth.validation and does no I/O',
    (tenantId) => {
      const { service, repo } = build()
      let caught: unknown = null
      try {
        service.forTenant(tenantId as never)
      } catch (error) {
        caught = error
      }
      expect(caught).toBeInstanceOf(AuthException)
      expect((caught as AuthException).getResponse()).toMatchObject({
        error: { code: AUTH_ERROR_CODES.VALIDATION, details: [{ field: 'tenantId' }] }
      })
      expect(repo.calls).toEqual([])
    }
  )

  it('returns a frozen surface of exactly list, get, issue, revoke and rotate', () => {
    const surface = build().service.forTenant('a')
    expect(Object.isFrozen(surface)).toBe(true)
    expect(Object.keys(surface).sort()).toEqual(['get', 'issue', 'list', 'revoke', 'rotate'])
  })

  it('reads one of its own keys', async () => {
    const { service } = build()
    expect(await service.forTenant('a').get(id(3))).toMatchObject({
      id: id(3),
      tenantId: 'a',
      workspaceId: 'w1',
      state: 'active'
    })
  })

  it('answers a key of another tenant, an installation key and an unknown id with the same refusal', async () => {
    const { service } = build()
    const mine = service.forTenant('a')
    const unknown = shape(await refusal(mine.get(id(99))))
    expect(unknown.status).toBe(404)
    expect(unknown.body).toMatchObject({ error: { code: AUTH_ERROR_CODES.API_KEY_NOT_FOUND } })
    for (const foreign of [id(5), id(1), id(2)]) {
      expect(shape(await refusal(mine.get(foreign)))).toEqual(unknown)
    }
    expect(shape(await refusal(mine.get('not-a-uuid')))).toEqual(unknown)
  })

  it('lists only its own keys, newest first, whatever the other tenants hold', async () => {
    const { service, repo } = build()
    const page = await service.forTenant('a').list({ state: 'all' })
    expect(ids(page.items)).toEqual([id(4), id(3)])
    expect(repo.queries.at(-1)).toMatchObject({ tenantId: 'a' })
  })

  it('lists only its own keys when the repository ignores the tenant filter', async () => {
    const { service } = build(new IgnoringFiltersRepository(ALL.map((row) => ({ ...row }))))
    const page = await service.forTenant('a').list({ state: 'all' })
    expect(ids(page.items)).toEqual([id(3), id(4)])
    expect(page.items.every((item) => item.tenantId === 'a')).toBe(true)
  })

  it('never returns an installation key, with or without a level filter smuggled in', async () => {
    const { service, repo } = build(new IgnoringFiltersRepository(ALL.map((row) => ({ ...row }))))
    const params = { state: 'all', level: 'installation', tenantId: 'b' } as never
    const page = await service.forTenant('a').list(params)
    expect(ids(page.items)).toEqual([id(3), id(4)])
    const sent = repo.queries.at(-1)
    expect(sent).toMatchObject({ tenantId: 'a' })
    expect(sent).not.toHaveProperty('level')
  })

  it('narrows to a workspace inside the tenant without leaving it', async () => {
    const { service } = build()
    const page = await service.forTenant('a').list({ workspaceId: 'w2' })
    expect(ids(page.items)).toEqual([id(4)])
    const other = await service.forTenant('b').list({ workspaceId: 'w2' })
    expect(other.items).toEqual([])
  })

  it('answers feature_not_configured with 501 when the repository has no list', async () => {
    const service = new ApiKeyService(
      new MemoryApiKeyRepository(ALL.map((row) => ({ ...row }))),
      new FakeClock(),
      makeOptions(),
      hooksRefOf(null)
    )
    const error = await refusal(service.forTenant('a').list())
    expect(error.getStatus()).toBe(501)
  })

  it('passes the repository cursor on and keeps at most limit rows', async () => {
    const { service } = build(new IgnoringFiltersRepository(ALL.map((row) => ({ ...row }))))
    const page = await service.forTenant('a').list({ state: 'all', limit: 1 })
    expect(ids(page.items)).toEqual([id(3)])
    expect(page.nextCursor).toBe('cursor-1')
  })

  it('drops the rows an adapter returns beyond limit and passes its cursor on unchanged', async () => {
    const third = makeRow({ id: id(6), createdAt: at(0), tenantId: 'a' })
    const rows = [OF_A, OF_A_OTHER_WORKSPACE, third].map((row) => ({ ...row }))
    const { service } = build(new IgnoringFiltersRepository(rows))
    const page = await service.forTenant('a').list({ state: 'all', limit: 1 })
    expect(page.items).toHaveLength(1)
    expect(page.nextCursor).toBe('cursor-1')
    const operator = await service.list({ state: 'all', limit: 1, tenantId: 'a' })
    expect(operator.items).toHaveLength(1)
    expect(operator.nextCursor).toBe('cursor-1')
  })

  it.each([
    ['tenant and workspace', { tenantId: 'a', workspaceId: 'w1' }],
    ['tenant only', { tenantId: 'a' }]
  ])('keeps the %s of a key when it is rotated', async (_what, owner) => {
    const { service, repo } = build(new ListingApiKeyRepository([makeRow({ id: id(9), ...owner })]))
    const issued = await service.rotate(id(9), { overlapSeconds: 0, actor: 'dashboard:u-1' })
    expect(repo.rows.get(issued.record.id)).toMatchObject(owner)
    const seen = await service.forTenant('a').list({ state: 'all', limit: 10 })
    expect(ids(seen.items)).toContain(issued.record.id)
    const installation = await service.list({ state: 'all', limit: 10, level: 'installation' })
    expect(ids(installation.items)).not.toContain(issued.record.id)
  })

  it.each([
    ['absent', {}],
    ['null', { tenantId: null, workspaceId: null }]
  ])('rotates a key whose owner is %s into one with no owner fields', async (_what, owner) => {
    const { service, repo } = build(new ListingApiKeyRepository([makeRow({ id: id(9), ...owner })]))
    const issued = await service.rotate(id(9), { overlapSeconds: 0 })
    const stored = repo.rows.get(issued.record.id)
    expect(stored).toBeDefined()
    expect(stored).not.toHaveProperty('tenantId')
    expect(stored).not.toHaveProperty('workspaceId')
  })

  it('offers no method that moves a key to another owner', () => {
    const surface = build().service.forTenant('a')
    for (const name of ['reassign', 'transfer', 'setTenant', 'update'])
      expect(name in surface).toBe(false)
  })
})
