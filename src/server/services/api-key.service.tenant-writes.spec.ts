/**
 * @fileoverview Ownership on the write side of the key service: a tenant surface issues, revokes and
 * rotates only its own keys, a tenant-owned key is never managed anonymously, installation scopes
 * stay off tenant keys, the per-tenant limit holds, and a repository that drops the owner is caught.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import type { AuthApiKey } from '../interfaces/api-key-repository.interface'
import type { ApiKeyLifecycleEvent } from '../interfaces/auth-hooks.interface'
import { eventOf } from '../__tests__/log-events'
import { ApiKeyService } from './api-key.service'
import {
  FakeClock,
  ListingApiKeyRepository,
  MemoryApiKeyRepository,
  makeOptions,
  makeRow
} from './__tests__/api-key-fixtures'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ACTOR = 'dashboard:u-1'

/** Drops the owner the way a repository that ignores the columns would. */
class OwnerDroppingRepository extends ListingApiKeyRepository {
  override async create(
    row: Parameters<ListingApiKeyRepository['create']>[0]
  ): Promise<AuthApiKey> {
    const { tenantId: _tenantId, workspaceId: _workspaceId, ...rest } = row
    return await super.create(rest)
  }
}

/** Stores the tenant but moves the workspace. */
class WorkspaceMovingRepository extends ListingApiKeyRepository {
  override async create(
    row: Parameters<ListingApiKeyRepository['create']>[0]
  ): Promise<AuthApiKey> {
    return await super.create({ ...row, workspaceId: 'elsewhere' })
  }
}

function build(
  options: {
    repo?: ListingApiKeyRepository
    apiKeys?: Parameters<typeof makeOptions>[0]
  } = {}
): {
  service: ApiKeyService
  repo: ListingApiKeyRepository
  events: ApiKeyLifecycleEvent[]
} {
  const repo = options.repo ?? new ListingApiKeyRepository([])
  const events: ApiKeyLifecycleEvent[] = []
  const hooks = {
    onApiKeyLifecycle: (event: ApiKeyLifecycleEvent): void => {
      events.push(event)
    }
  }
  return {
    service: new ApiKeyService(
      repo,
      new FakeClock(),
      makeOptions(options.apiKeys),
      hooksRefOf(hooks)
    ),
    repo,
    events
  }
}

async function codeOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (err) {
    return (err as { getResponse(): { error: { code: string } } }).getResponse().error.code
  }
  return undefined
}

async function statusOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (err) {
    return (err as { getStatus(): number }).getStatus()
  }
  return undefined
}

async function fieldOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (err) {
    const details = (err as { getResponse(): { error: { details: unknown } } }).getResponse().error
      .details as Array<{ field: string }>
    return details[0]?.field
  }
  return undefined
}

async function detailOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (err) {
    const details = (err as { getResponse(): { error: { details: unknown } } }).getResponse().error
      .details as Array<{ field: string; message: string }>
    return details[0]
  }
  return undefined
}

afterEach(() => {
  jest.restoreAllMocks()
})

describe('ApiKeyService tenant writes', () => {
  describe('issue', () => {
    it('stores the tenant and the workspace of a key issued through a tenant surface', async () => {
      const { service, repo } = build()
      const issued = await service
        .forTenant('a')
        .issue({ label: 'ci', scopes: ['read'], actor: ACTOR, workspaceId: 'w1' })
      expect(repo.rows.get(issued.record.id)).toMatchObject({
        tenantId: 'a',
        workspaceId: 'w1',
        createdBy: ACTOR
      })
      expect(issued.record).toMatchObject({ tenantId: 'a', workspaceId: 'w1' })
    })

    it('stores the tenant a key is issued for through the operator surface', async () => {
      const { service, repo } = build()
      const issued = await service.issue({
        label: 'ci',
        scopes: ['read'],
        actor: ACTOR,
        tenantId: 'a'
      })
      const stored = repo.rows.get(issued.record.id)
      expect(stored?.tenantId).toBe('a')
      expect(stored).not.toHaveProperty('workspaceId')
    })

    it('keeps an installation-level key ownerless and needs no actor for it', async () => {
      const { service, repo } = build()
      const issued = await service.issue({ label: 'ci', scopes: ['read'] })
      const stored = repo.rows.get(issued.record.id)
      expect(stored).not.toHaveProperty('tenantId')
      expect(stored).not.toHaveProperty('workspaceId')
    })

    it('refuses a tenant-owned key without an actor on both surfaces', async () => {
      const { service, repo } = build()
      expect(await fieldOf(service.issue({ label: 'ci', scopes: ['read'], tenantId: 'a' }))).toBe(
        'actor'
      )
      expect(
        await fieldOf(service.forTenant('a').issue({ label: 'ci', scopes: ['read'] } as never))
      ).toBe('actor')
      expect(repo.calls).not.toContain('create')
    })

    it('refuses a tenantId on a tenant surface that names another tenant', async () => {
      const { service, repo } = build()
      const surface = service.forTenant('a')
      const input = { label: 'ci', scopes: ['read'], actor: ACTOR, tenantId: 'b' }
      expect(await fieldOf(surface.issue(input as never))).toBe('tenantId')
      expect(repo.calls).not.toContain('create')
    })

    it.each([
      [
        'an operator call naming it',
        (svc: ApiKeyService) =>
          svc.issue({ label: 'ci', scopes: ['read'], actor: ACTOR, tenantId: '~acme' })
      ],
      [
        'a tenant surface bound to it',
        (svc: ApiKeyService) =>
          svc.forTenant('~acme').issue({ label: 'ci', scopes: ['read'], actor: ACTOR })
      ]
    ])(
      'refuses a tenant id that starts with the reserved character through %s',
      async (_name, call) => {
        const { service, repo } = build()
        expect(await fieldOf(call(service))).toBe('tenantId')
        expect(repo.calls).not.toContain('create')
      }
    )

    it('says why a tenant id that starts with the reserved character is refused', async () => {
      const { service } = build()
      const detail = (await detailOf(
        service.issue({ label: 'ci', scopes: ['read'], actor: ACTOR, tenantId: '~acme' })
      )) as { message: string }
      expect(detail.message).toContain('~')
    })

    it('still lets a tenant id hold the reserved character after its first position', async () => {
      const { service } = build()
      const issued = await service.issue({
        label: 'ci',
        scopes: ['read'],
        actor: ACTOR,
        tenantId: 'a~b'
      })
      expect(issued.record.tenantId).toBe('a~b')
    })

    it('refuses a workspaceId without a tenant', async () => {
      const { service, repo } = build()
      expect(
        await fieldOf(service.issue({ label: 'ci', scopes: ['read'], workspaceId: 'w1' }))
      ).toBe('workspaceId')
      expect(repo.calls).not.toContain('create')
    })

    it.each([
      ['tenantId', { tenantId: '' }],
      ['tenantId', { tenantId: 'a\nb' }],
      ['workspaceId', { tenantId: 'a', workspaceId: '' }]
    ])('refuses a malformed %s', async (field, owner) => {
      const { service } = build()
      expect(
        await fieldOf(service.issue({ label: 'ci', scopes: ['read'], actor: ACTOR, ...owner }))
      ).toBe(field)
    })
  })

  describe('installation scopes', () => {
    const apiKeys = { installationScopes: ['admin'] }

    it('refuses a tenant-owned key that asks for an installation scope', async () => {
      const { service, repo } = build({ apiKeys })
      expect(
        await fieldOf(
          service.forTenant('a').issue({ label: 'ci', scopes: ['read', 'admin'], actor: ACTOR })
        )
      ).toBe('scopes')
      expect(
        await fieldOf(
          service.issue({ label: 'ci', scopes: ['admin'], actor: ACTOR, tenantId: 'a' })
        )
      ).toBe('scopes')
      expect(repo.calls).not.toContain('create')
    })

    it('issues an installation scope to an installation-level key', async () => {
      const { service, repo } = build({ apiKeys })
      const issued = await service.issue({ label: 'ci', scopes: ['admin'] })
      expect(repo.rows.get(issued.record.id)?.scopes).toEqual(['admin'])
    })

    it('issues any other scope to a tenant-owned key', async () => {
      const { service } = build({ apiKeys })
      const issued = await service
        .forTenant('a')
        .issue({ label: 'ci', scopes: ['read', 'operate'], actor: ACTOR })
      expect(issued.record.scopes).toEqual(['read', 'operate'])
    })

    it('refuses to rotate a tenant row that already holds an installation scope', async () => {
      const row = makeRow({ id: id(1), tenantId: 'a', scopes: ['admin'] })
      const { service, repo } = build({ apiKeys, repo: new ListingApiKeyRepository([row]) })
      expect(
        await fieldOf(service.forTenant('a').rotate(id(1), { overlapSeconds: 0, actor: ACTOR }))
      ).toBe('scopes')
      expect(repo.calls).not.toContain('create')
    })

    it('rotates an installation-level key that holds an installation scope', async () => {
      const row = makeRow({ id: id(1), scopes: ['admin'] })
      const { service } = build({ apiKeys, repo: new ListingApiKeyRepository([row]) })
      const issued = await service.rotate(id(1), { overlapSeconds: 0 })
      expect(issued.record.scopes).toEqual(['admin'])
    })
  })

  describe('limit', () => {
    const apiKeys = { maxActivePerTenant: 2 }
    const rows = (...tenants: Array<string | undefined>): AuthApiKey[] =>
      tenants.map((tenantId, index) =>
        makeRow({ id: id(index + 1), ...(tenantId === undefined ? {} : { tenantId }) })
      )

    it('refuses an issue at the limit with 409 and writes nothing', async () => {
      const { service, repo, events } = build({
        apiKeys,
        repo: new ListingApiKeyRepository(rows('a', 'a'))
      })
      expect(
        await codeOf(service.forTenant('a').issue({ label: 'ci', scopes: ['read'], actor: ACTOR }))
      ).toBe(AUTH_ERROR_CODES.API_KEY_LIMIT_REACHED)
      expect(
        await statusOf(
          service.forTenant('a').issue({ label: 'ci', scopes: ['read'], actor: ACTOR })
        )
      ).toBe(409)
      expect(repo.calls).not.toContain('create')
      expect(events).toEqual([])
    })

    it('issues below the limit and counts only the tenant own active keys', async () => {
      const revoked = makeRow({ id: id(9), tenantId: 'a', revokedAt: new Date(0) })
      const expired = makeRow({ id: id(8), tenantId: 'a', expiresAt: new Date(0) })
      const { service } = build({
        apiKeys,
        repo: new ListingApiKeyRepository([...rows('a', 'b', 'b', undefined), revoked, expired])
      })
      const issued = await service
        .forTenant('a')
        .issue({ label: 'ci', scopes: ['read'], actor: ACTOR })
      expect(issued.record.tenantId).toBe('a')
    })

    it('applies the limit to the operator surface with a tenantId too', async () => {
      const { service } = build({ apiKeys, repo: new ListingApiKeyRepository(rows('a', 'a')) })
      expect(
        await codeOf(
          service.issue({ label: 'ci', scopes: ['read'], actor: ACTOR, tenantId: 'a' } as never)
        )
      ).toBe(AUTH_ERROR_CODES.API_KEY_LIMIT_REACHED)
    })

    it('does not limit an installation-level key', async () => {
      const { service } = build({ apiKeys, repo: new ListingApiKeyRepository(rows('a', 'a')) })
      await expect(service.issue({ label: 'ci', scopes: ['read'] })).resolves.toBeDefined()
    })

    it('never limits a rotation, so a tenant at the limit can still rotate', async () => {
      const { service } = build({ apiKeys, repo: new ListingApiKeyRepository(rows('a', 'a')) })
      const issued = await service
        .forTenant('a')
        .rotate(id(1), { overlapSeconds: 60, actor: ACTOR })
      expect(issued.record.tenantId).toBe('a')
    })

    it('counts across pages', async () => {
      const many = Array.from({ length: 101 }, (_, index) =>
        makeRow({ id: id(index + 1), tenantId: 'a', createdAt: new Date(index * 1000) })
      )
      const { service, repo } = build({
        apiKeys: { maxActivePerTenant: 101 },
        repo: new ListingApiKeyRepository(many)
      })
      expect(
        await codeOf(service.forTenant('a').issue({ label: 'ci', scopes: ['read'], actor: ACTOR }))
      ).toBe(AUTH_ERROR_CODES.API_KEY_LIMIT_REACHED)
      expect(repo.queries).toHaveLength(2)
      expect(repo.queries[0]?.cursor).toBeUndefined()
      expect(repo.queries[1]?.cursor).toEqual(expect.any(String))
    })

    it('stops reading once the limit is reached', async () => {
      const many = Array.from({ length: 150 }, (_, index) =>
        makeRow({ id: id(index + 1), tenantId: 'a', createdAt: new Date(index * 1000) })
      )
      const { service, repo } = build({ apiKeys, repo: new ListingApiKeyRepository(many) })
      await codeOf(service.forTenant('a').issue({ label: 'ci', scopes: ['read'], actor: ACTOR }))
      expect(repo.queries).toHaveLength(1)
    })

    it('answers 501 when a limit is set and the repository cannot list', async () => {
      const service = new ApiKeyService(
        new MemoryApiKeyRepository([]),
        new FakeClock(),
        makeOptions(apiKeys),
        hooksRefOf(null)
      )
      expect(
        await codeOf(service.forTenant('a').issue({ label: 'ci', scopes: ['read'], actor: ACTOR }))
      ).toBe(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
      expect(
        await statusOf(
          service.forTenant('a').issue({ label: 'ci', scopes: ['read'], actor: ACTOR })
        )
      ).toBe(501)
    })

    it('does not need list when no limit is set', async () => {
      const service = new ApiKeyService(
        new MemoryApiKeyRepository([]),
        new FakeClock(),
        makeOptions(),
        hooksRefOf(null)
      )
      await expect(
        service.forTenant('a').issue({ label: 'ci', scopes: ['read'], actor: ACTOR })
      ).resolves.toBeDefined()
    })

    it('refuses to admit on a count it cannot finish', async () => {
      class Endless extends ListingApiKeyRepository {
        override async list(): Promise<{ items: AuthApiKey[]; nextCursor: string | null }> {
          this.enter('list')
          return { items: [], nextCursor: 'again' }
        }
      }
      const { service, repo } = build({ apiKeys, repo: new Endless([]) })
      expect(
        await codeOf(service.forTenant('a').issue({ label: 'ci', scopes: ['read'], actor: ACTOR }))
      ).toBe(AUTH_ERROR_CODES.INTERNAL)
      expect(repo.calls.filter((name) => name === 'list')).toHaveLength(3)
      expect(repo.calls).not.toContain('create')
    })
  })

  describe('read-back', () => {
    it.each([
      ['drops the tenant', OwnerDroppingRepository],
      ['moves the workspace', WorkspaceMovingRepository]
    ])('revokes the new key and refuses when the repository %s', async (_what, Repo) => {
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
      const { service, repo, events } = build({ repo: new Repo([]) })
      expect(
        await codeOf(
          service
            .forTenant('a')
            .issue({ label: 'ci', scopes: ['read'], actor: ACTOR, workspaceId: 'w1' })
        )
      ).toBe(AUTH_ERROR_CODES.INTERNAL)
      const [row] = [...repo.rows.values()]
      expect(repo.rows.size).toBe(1)
      expect(row?.revokedAt).not.toBeNull()
      expect(row?.revokedBy).toBe(ACTOR)
      expect(events).toEqual([])
      expect(error).toHaveBeenCalledWith(eventOf('AUTH_API_KEY_OWNER_NOT_STORED'))
    })

    it('reads the new key back by its id', async () => {
      class Recording extends ListingApiKeyRepository {
        reads: string[] = []
        override async findById(key: string): Promise<AuthApiKey | null> {
          this.reads.push(key)
          return await super.findById(key)
        }
      }
      const repo = new Recording([])
      const { service } = build({ repo })
      const issued = await service
        .forTenant('a')
        .issue({ label: 'ci', scopes: ['read'], actor: ACTOR })
      expect(repo.reads).toEqual([issued.record.id])
    })

    it('does not read back a key that has no tenant', async () => {
      const { service, repo } = build()
      await service.issue({ label: 'ci', scopes: ['read'] })
      expect(repo.calls).not.toContain('findById')
    })

    it('refuses a rotation whose replacement lost the tenant, and leaves the old key valid', async () => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
      const old = makeRow({ id: id(1), tenantId: 'a' })
      const repo = new OwnerDroppingRepository([old])
      const { service, events } = build({ repo })
      expect(
        await codeOf(service.forTenant('a').rotate(id(1), { overlapSeconds: 0, actor: ACTOR }))
      ).toBe(AUTH_ERROR_CODES.INTERNAL)
      expect(repo.rows.get(id(1))?.revokedAt).toBeNull()
      expect(events).toEqual([])
    })
  })

  describe('messages and confinement', () => {
    it('admits an input that names the tenant the surface is confined to', async () => {
      const { service } = build()
      const issued = await service
        .forTenant('a')
        .issue({ label: 'ci', scopes: ['read'], actor: ACTOR, tenantId: 'a' } as never)
      expect(issued.record.tenantId).toBe('a')
    })

    it.each([
      [
        'another tenant than the surface',
        (service: ApiKeyService) =>
          service
            .forTenant('a')
            .issue({ label: 'ci', scopes: ['read'], actor: ACTOR, tenantId: 'b' } as never),
        { field: 'tenantId', message: 'tenantId must be the tenant this call is confined to' }
      ],
      [
        'a workspace without a tenant',
        (service: ApiKeyService) =>
          service.issue({ label: 'ci', scopes: ['read'], workspaceId: 'w1' }),
        { field: 'workspaceId', message: 'workspaceId needs a tenantId' }
      ],
      [
        'an installation scope on a tenant key',
        (service: ApiKeyService) =>
          service.forTenant('a').issue({ label: 'ci', scopes: ['admin'], actor: ACTOR }),
        {
          field: 'scopes',
          message: 'a tenant-owned key cannot hold an installation-level scope'
        }
      ],
      [
        'a tenant key without an actor',
        (service: ApiKeyService) =>
          service.forTenant('a').issue({ label: 'ci', scopes: ['read'] } as never),
        { field: 'actor', message: 'actor is required for a tenant-owned key' }
      ]
    ])('names the field and the reason for %s', async (_what, call, expected) => {
      const { service } = build({
        apiKeys: { installationScopes: ['admin'], scopes: ['read', 'admin'] }
      })
      expect(await detailOf(call(service))).toEqual(expected)
    })

    it('revokes its own key when no hook is listening', async () => {
      const repo = new ListingApiKeyRepository([
        makeRow({ id: id(1), tenantId: 'a' }),
        makeRow({ id: id(2), tenantId: 'b' })
      ])
      const service = new ApiKeyService(repo, new FakeClock(), makeOptions(), hooksRefOf(null))
      await service.forTenant('a').revoke(id(1), ACTOR)
      expect(repo.rows.get(id(1))?.revokedAt).not.toBeNull()
      expect(await codeOf(service.forTenant('a').revoke(id(2), ACTOR))).toBe(
        AUTH_ERROR_CODES.API_KEY_NOT_FOUND
      )
      expect(repo.rows.get(id(2))?.revokedAt).toBeNull()
    })
  })

  describe('revoke', () => {
    it('revokes one of its own keys with the actor and announces the owner', async () => {
      const { service, repo, events } = build({
        repo: new ListingApiKeyRepository([
          makeRow({ id: id(1), tenantId: 'a', workspaceId: 'w1' })
        ])
      })
      await service.forTenant('a').revoke(id(1), ACTOR)
      expect(repo.rows.get(id(1))).toMatchObject({ revokedBy: ACTOR })
      expect(events).toMatchObject([{ type: 'revoked', tenantId: 'a', workspaceId: 'w1' }])
    })

    it.each([
      ['another tenant', makeRow({ id: id(1), tenantId: 'b' })],
      ['an installation-level key', makeRow({ id: id(1) })]
    ])('answers not found for %s and revokes nothing', async (_what, row) => {
      const { service, repo, events } = build({ repo: new ListingApiKeyRepository([row]) })
      expect(await codeOf(service.forTenant('a').revoke(id(1), ACTOR))).toBe(
        AUTH_ERROR_CODES.API_KEY_NOT_FOUND
      )
      expect(repo.calls).not.toContain('markRevoked')
      expect(events).toEqual([])
    })

    it('answers not found for an unknown id and a malformed one without writing', async () => {
      const { service, repo } = build()
      expect(await codeOf(service.forTenant('a').revoke(id(7), ACTOR))).toBe(
        AUTH_ERROR_CODES.API_KEY_NOT_FOUND
      )
      expect(await codeOf(service.forTenant('a').revoke('nope', ACTOR))).toBe(
        AUTH_ERROR_CODES.API_KEY_NOT_FOUND
      )
      expect(repo.calls).not.toContain('markRevoked')
    })

    it('needs an actor to revoke a tenant-owned key on either surface', async () => {
      const row = makeRow({ id: id(1), tenantId: 'a' })
      const { service, repo } = build({ repo: new ListingApiKeyRepository([row]) })
      expect(await fieldOf(service.revoke(id(1)))).toBe('actor')
      expect(await fieldOf(service.forTenant('a').revoke(id(1), undefined as never))).toBe('actor')
      expect(repo.calls).not.toContain('markRevoked')
    })

    it('still revokes an installation-level key without an actor', async () => {
      const { service, repo } = build({
        repo: new ListingApiKeyRepository([makeRow({ id: id(1) })])
      })
      await service.revoke(id(1))
      expect(repo.rows.get(id(1))?.revokedAt).not.toBeNull()
    })

    it('revokes a tenant-owned key through the operator surface with an actor', async () => {
      const { service, repo } = build({
        repo: new ListingApiKeyRepository([makeRow({ id: id(1), tenantId: 'a' })])
      })
      await service.revoke(id(1), ACTOR)
      expect(repo.rows.get(id(1))?.revokedBy).toBe(ACTOR)
    })

    it('does not announce a second revoke of a key that is already revoked', async () => {
      const { service, events } = build({
        repo: new ListingApiKeyRepository([
          makeRow({ id: id(1), tenantId: 'a', revokedAt: new Date(0) })
        ])
      })
      await service.forTenant('a').revoke(id(1), ACTOR)
      expect(events).toEqual([])
    })
  })

  describe('rotate', () => {
    it('rotates one of its own keys, carrying the owner and announcing it', async () => {
      const { service, repo, events } = build({
        repo: new ListingApiKeyRepository([
          makeRow({ id: id(1), tenantId: 'a', workspaceId: 'w1' })
        ])
      })
      const issued = await service.forTenant('a').rotate(id(1), { overlapSeconds: 0, actor: ACTOR })
      expect(repo.rows.get(issued.record.id)).toMatchObject({
        tenantId: 'a',
        workspaceId: 'w1',
        createdBy: ACTOR,
        rotatedFromId: id(1)
      })
      expect(events).toMatchObject([
        { type: 'rotated', tenantId: 'a', workspaceId: 'w1', rotatedFromId: id(1) },
        { type: 'revoked', keyId: id(1), tenantId: 'a', workspaceId: 'w1' }
      ])
    })

    it.each([
      ['another tenant', makeRow({ id: id(1), tenantId: 'b' })],
      ['an installation-level key', makeRow({ id: id(1) })]
    ])('answers not found for %s and creates nothing', async (_what, row) => {
      const { service, repo } = build({ repo: new ListingApiKeyRepository([row]) })
      expect(
        await codeOf(service.forTenant('a').rotate(id(1), { overlapSeconds: 0, actor: ACTOR }))
      ).toBe(AUTH_ERROR_CODES.API_KEY_NOT_FOUND)
      expect(repo.calls).not.toContain('create')
    })

    it('answers not found for a revoked key of its own', async () => {
      const { service } = build({
        repo: new ListingApiKeyRepository([
          makeRow({ id: id(1), tenantId: 'a', revokedAt: new Date(0) })
        ])
      })
      expect(
        await codeOf(service.forTenant('a').rotate(id(1), { overlapSeconds: 0, actor: ACTOR }))
      ).toBe(AUTH_ERROR_CODES.API_KEY_NOT_FOUND)
    })

    it('needs an actor to rotate a tenant-owned key on either surface', async () => {
      const row = makeRow({ id: id(1), tenantId: 'a' })
      const { service, repo } = build({ repo: new ListingApiKeyRepository([row]) })
      expect(await fieldOf(service.rotate(id(1), { overlapSeconds: 0 }))).toBe('actor')
      expect(
        await fieldOf(service.forTenant('a').rotate(id(1), { overlapSeconds: 0 } as never))
      ).toBe('actor')
      expect(repo.calls).not.toContain('create')
    })

    it.each([
      [
        'an operator call',
        (svc: ApiKeyService) => svc.rotate(id(1), { overlapSeconds: 0, actor: ACTOR })
      ],
      [
        'a tenant surface bound to it',
        (svc: ApiKeyService) =>
          svc.forTenant('~acme').rotate(id(1), { overlapSeconds: 0, actor: ACTOR })
      ]
    ])(
      'refuses to rotate a key stored under a reserved tenant id through %s',
      async (_what, call) => {
        const { service, repo } = build({
          repo: new ListingApiKeyRepository([makeRow({ id: id(1), tenantId: '~acme' })])
        })
        expect(await fieldOf(call(service))).toBe('tenantId')
        expect(repo.calls).not.toContain('create')
        expect(repo.rows.get(id(1))?.revokedAt ?? null).toBeNull()
      }
    )

    it('rotates an installation-level key without an actor', async () => {
      const { service } = build({ repo: new ListingApiKeyRepository([makeRow({ id: id(1) })]) })
      await expect(service.rotate(id(1), { overlapSeconds: 0 })).resolves.toBeDefined()
    })
  })

  describe('events', () => {
    it('names the tenant and workspace of an issued key and nothing secret', async () => {
      const { service, events } = build()
      const issued = await service
        .forTenant('a')
        .issue({ label: 'ci', scopes: ['read'], actor: ACTOR, workspaceId: 'w1' })
      expect(events).toEqual([
        {
          type: 'issued',
          keyId: issued.record.id,
          label: 'ci',
          scopes: ['read'],
          actor: ACTOR,
          rotatedFromId: null,
          expiresAt: null,
          tenantId: 'a',
          workspaceId: 'w1'
        }
      ])
      expect(JSON.stringify(events)).not.toContain(issued.key)
    })
  })
})
