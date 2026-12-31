/**
 * @fileoverview `ApiKeyService` provenance and lifecycle hook: the actor on issue, rotate and
 * revoke, the one event per state change written, and the page the service trusts the repository for.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import type { AuthApiKey } from '../interfaces/api-key-repository.interface'
import type { ApiKeyLifecycleEvent, IAuthHooks } from '../interfaces/auth-hooks.interface'
import { ApiKeyService } from './api-key.service'
import {
  FakeClock,
  KEY_ID,
  ListingApiKeyRepository,
  MemoryApiKeyRepository,
  SENTINEL_SECRET,
  makeOptions,
  makeRow
} from './__tests__/api-key-fixtures'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const OTHER_ID = '7d1f0a52-93b4-4c18-8e6a-2b5c9e4f1a03'

function build(options: { hooks?: IAuthHooks | null; repo?: MemoryApiKeyRepository } = {}): {
  service: ApiKeyService
  repo: MemoryApiKeyRepository
  events: ApiKeyLifecycleEvent[]
} {
  const repo = options.repo ?? new MemoryApiKeyRepository([makeRow()])
  const events: ApiKeyLifecycleEvent[] = []
  const hooks =
    options.hooks === undefined
      ? {
          onApiKeyLifecycle: (event: ApiKeyLifecycleEvent): void => {
            events.push(event)
          }
        }
      : options.hooks
  return {
    service: new ApiKeyService(repo, new FakeClock(), makeOptions(), hooksRefOf(hooks)),
    repo,
    events
  }
}

/** The `details` of the refusal `promise` ends in, or `undefined` when it resolves. */
async function detailsOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (err) {
    return (err as { getResponse(): { error: { details: unknown } } }).getResponse().error.details
  }
  return undefined
}

async function codeOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (err) {
    return (err as { getResponse(): { error: { code: string } } }).getResponse().error.code
  }
  return undefined
}

afterEach(() => {
  jest.restoreAllMocks()
})

describe('ApiKeyService actor and lifecycle', () => {
  describe('issue', () => {
    it('stores the actor as the issuer and announces issued with the key it wrote', async () => {
      const { service, repo, events } = build({ repo: new MemoryApiKeyRepository() })
      const expiresAt = new Date('2027-01-01T00:00:00.000Z')
      const { record } = await service.issue({
        label: 'ci',
        scopes: ['read'],
        expiresAt,
        actor: 'dashboard:u-1'
      })
      expect(repo.rows.get(record.id)?.createdBy).toBe('dashboard:u-1')
      expect(record.createdBy).toBe('dashboard:u-1')
      expect(events).toEqual([
        {
          type: 'issued',
          keyId: record.id,
          label: 'ci',
          scopes: ['read'],
          actor: 'dashboard:u-1',
          rotatedFromId: null,
          expiresAt: '2027-01-01T00:00:00.000Z',
          tenantId: null,
          workspaceId: null
        }
      ])
    })

    it('reads the actor once, so an input changed during the write cannot split the row from the event', async () => {
      const { service, repo, events } = build({ repo: new MemoryApiKeyRepository() })
      let reads = 0
      const input = {
        label: 'ci',
        scopes: ['read'],
        get actor(): unknown {
          reads += 1
          return reads === 1 ? 'dashboard:u-1' : 42
        }
      }
      const { record } = await service.issue(input as never)
      expect(reads).toBe(1)
      expect(repo.rows.get(record.id)?.createdBy).toBe('dashboard:u-1')
      expect(events).toHaveLength(1)
      expect(events[0]?.actor).toBe('dashboard:u-1')
    })

    it('records no issuer and reports a null actor and expiry when none was given', async () => {
      const { service, repo, events } = build({ repo: new MemoryApiKeyRepository() })
      const { record } = await service.issue({ label: 'ci', scopes: ['read'] })
      expect(repo.rows.get(record.id)).not.toHaveProperty('createdBy')
      expect(events[0]).toMatchObject({ actor: null, expiresAt: null })
    })

    it('carries no secret, digest or plaintext key in the event', async () => {
      const { service, events } = build({ repo: new MemoryApiKeyRepository() })
      const issued = await service.issue({ label: 'ci', scopes: ['read'] })
      const text = JSON.stringify(events)
      expect(text).not.toContain(issued.key)
      expect(text).not.toContain(SENTINEL_SECRET)
      expect(Object.keys(events[0] as object).sort()).toEqual([
        'actor',
        'expiresAt',
        'keyId',
        'label',
        'rotatedFromId',
        'scopes',
        'tenantId',
        'type',
        'workspaceId'
      ])
    })

    it('freezes the event so a hook cannot alter what another reads', async () => {
      const { service, events } = build({ repo: new MemoryApiKeyRepository() })
      await service.issue({ label: 'ci', scopes: ['read'] })
      expect(Object.isFrozen(events[0])).toBe(true)
      expect(Object.isFrozen(events[0]?.scopes)).toBe(true)
    })
  })

  describe('an actor that is not valid', () => {
    it('names the actor field in the refusal', async () => {
      const { service } = build()
      expect(await detailsOf(service.revoke(KEY_ID, ''))).toEqual([
        { field: 'actor', message: expect.stringMatching(/^actor must be 1 to/) }
      ])
    })

    it.each([
      ['empty', ''],
      ['blank', '   '],
      ['with a control character', 'a\nb'],
      ['too long', 'x'.repeat(129)],
      ['not a string', 7 as never]
    ])(
      'is refused as auth.validation on issue, rotate and revoke with nothing written when %s',
      async (_name, actor) => {
        const { service, repo, events } = build()
        expect(await codeOf(service.issue({ label: 'ci', scopes: ['read'], actor }))).toBe(
          AUTH_ERROR_CODES.VALIDATION
        )
        expect(await codeOf(service.rotate(KEY_ID, { overlapSeconds: 0, actor }))).toBe(
          AUTH_ERROR_CODES.VALIDATION
        )
        expect(await codeOf(service.revoke(KEY_ID, actor))).toBe(AUTH_ERROR_CODES.VALIDATION)
        expect(repo.calls).toEqual([])
        expect(events).toEqual([])
      }
    )
  })

  describe('rotate', () => {
    it('with an overlap of 0 announces rotated for the new key and revoked for the old one', async () => {
      const { service, repo, events } = build()
      const { record } = await service.rotate(KEY_ID, { overlapSeconds: 0, actor: 'dashboard:u-2' })
      expect(repo.rows.get(record.id)?.createdBy).toBe('dashboard:u-2')
      expect(repo.rows.get(KEY_ID)?.revokedBy).toBe('dashboard:u-2')
      expect(events.map((event) => [event.type, event.keyId, event.rotatedFromId])).toEqual([
        ['rotated', record.id, KEY_ID],
        ['revoked', KEY_ID, null]
      ])
      expect(events.every((event) => event.actor === 'dashboard:u-2')).toBe(true)
    })

    it('with an overlap above 0 announces rotated only, the old key just expiring later', async () => {
      const { service, repo, events } = build()
      const { record } = await service.rotate(KEY_ID, { overlapSeconds: 60 })
      expect(events.map((event) => event.type)).toEqual(['rotated'])
      expect(events[0]).toMatchObject({ keyId: record.id, rotatedFromId: KEY_ID, actor: null })
      expect(repo.rows.get(KEY_ID)?.revokedAt).toBeNull()
    })

    it('names the key the retired key itself replaced', async () => {
      const row = makeRow({ rotatedFromId: OTHER_ID })
      const { service, events } = build({ repo: new MemoryApiKeyRepository([row]) })
      await service.rotate(KEY_ID, { overlapSeconds: 0 })
      expect(events[1]).toMatchObject({ type: 'revoked', keyId: KEY_ID, rotatedFromId: OTHER_ID })
    })

    it('announces no revocation when the repository says nothing was revoked', async () => {
      class Refusing extends MemoryApiKeyRepository {
        override async markRevoked(): Promise<boolean> {
          return false
        }
      }
      const { service, events } = build({ repo: new Refusing([makeRow()]) })
      await service.rotate(KEY_ID, { overlapSeconds: 0 })
      expect(events.map((event) => event.type)).toEqual(['rotated'])
    })

    it('announces nothing for a key that is not active', async () => {
      const row = makeRow({ revokedAt: new Date('2026-05-02T00:00:00.000Z') })
      const { service, events } = build({ repo: new MemoryApiKeyRepository([row]) })
      expect(await codeOf(service.rotate(KEY_ID, { overlapSeconds: 0 }))).toBe(
        AUTH_ERROR_CODES.API_KEY_NOT_FOUND
      )
      expect(events).toEqual([])
    })
  })

  describe('revoke', () => {
    it('stores who revoked the key and announces revoked with the key it names', async () => {
      const { service, repo, events } = build()
      await service.revoke(KEY_ID, 'dashboard:u-3')
      expect(repo.rows.get(KEY_ID)?.revokedBy).toBe('dashboard:u-3')
      expect(events).toEqual([
        {
          type: 'revoked',
          keyId: KEY_ID,
          label: 'automation',
          scopes: ['read', 'operate'],
          actor: 'dashboard:u-3',
          rotatedFromId: null,
          expiresAt: null,
          tenantId: null,
          workspaceId: null
        }
      ])
    })

    it('hands the repository no actor when none was given, and the event a null one', async () => {
      const { service, repo, events } = build()
      await service.revoke(KEY_ID)
      expect(repo.rows.get(KEY_ID)).not.toHaveProperty('revokedBy')
      expect(events[0]).toMatchObject({ type: 'revoked', actor: null })
    })

    it('still carries the actor in the event when the repository ignores it', async () => {
      class Ignoring extends MemoryApiKeyRepository {
        override async markRevoked(id: string, at: Date): Promise<boolean> {
          return super.markRevoked(id, at)
        }
      }
      const { service, repo, events } = build({ repo: new Ignoring([makeRow()]) })
      await service.revoke(KEY_ID, 'dashboard:u-3')
      expect(repo.rows.get(KEY_ID)).not.toHaveProperty('revokedBy')
      expect(events[0]).toMatchObject({ actor: 'dashboard:u-3' })
    })

    it('announces nothing for a key that was already revoked, and still succeeds', async () => {
      const row = makeRow({ revokedAt: new Date('2026-05-02T00:00:00.000Z') })
      const { service, events } = build({ repo: new MemoryApiKeyRepository([row]) })
      await expect(service.revoke(KEY_ID)).resolves.toBeUndefined()
      expect(events).toEqual([])
    })

    it.each([
      ['a key that does not exist', OTHER_ID],
      ['an id that is not a UUID', 'nope']
    ])('answers auth.api_key_not_found and announces nothing for %s', async (_name, id) => {
      const { service, events } = build()
      expect(await codeOf(service.revoke(id, 'dashboard:u-3'))).toBe(
        AUTH_ERROR_CODES.API_KEY_NOT_FOUND
      )
      expect(events).toEqual([])
    })

    it('refuses with not found and announces nothing when the key is deleted between the read and the write', async () => {
      class Vanishing extends MemoryApiKeyRepository {
        override async findById(id: string): Promise<AuthApiKey | null> {
          const row = await super.findById(id)
          this.rows.delete(id)
          return row
        }
      }
      const repo = new Vanishing([makeRow()])
      const { service, events } = build({ repo })
      expect(await codeOf(service.revoke(KEY_ID))).toBe(AUTH_ERROR_CODES.API_KEY_NOT_FOUND)
      expect(repo.calls).toEqual(['findById', 'markRevoked'])
      expect(events).toEqual([])
    })

    it('announces nothing when the read finds no key although the write succeeds', async () => {
      class Racing extends MemoryApiKeyRepository {
        override async markRevoked(id: string, at: Date, by?: string): Promise<boolean> {
          const result = await super.markRevoked(id, at, by)
          this.rows.delete(id)
          return result
        }
      }
      const repo = new Racing([makeRow()])
      const { service, events } = build({ repo })
      const read = repo.findById.bind(repo)
      repo.findById = async (id): Promise<AuthApiKey | null> => {
        await read(id)
        return null
      }
      await service.revoke(KEY_ID)
      expect(events).toEqual([])
    })

    it('reads the key only when a hook is listening or no actor was given', async () => {
      const silent = build({ hooks: null })
      await silent.service.revoke(KEY_ID, 'dashboard:u-3')
      expect(silent.repo.calls).toEqual(['markRevoked'])
      const anonymous = build({ hooks: null })
      await anonymous.service.revoke(KEY_ID)
      expect(anonymous.repo.calls).toEqual(['findById', 'markRevoked'])
      const listening = build()
      await listening.service.revoke(KEY_ID, 'dashboard:u-3')
      expect(listening.repo.calls).toEqual(['findById', 'markRevoked'])
    })
  })

  describe('the hook', () => {
    it('is not awaited: a hook that never settles does not hold the call', async () => {
      const hooks: IAuthHooks = { onApiKeyLifecycle: () => new Promise<void>(() => undefined) }
      const { service } = build({ hooks, repo: new MemoryApiKeyRepository() })
      await expect(service.issue({ label: 'ci', scopes: ['read'] })).resolves.toMatchObject({
        record: { label: 'ci' }
      })
    })

    it.each([
      ['rejects', (): Promise<void> => Promise.reject(new Error('sink down'))],
      [
        'throws',
        (): void => {
          throw new Error('sink down')
        }
      ]
    ])(
      'changes neither the result nor the write when it %s, and is logged without its message',
      async (_name, hook) => {
        const logged: unknown[] = []
        jest.spyOn(Logger.prototype, 'error').mockImplementation((message) => {
          logged.push(message)
        })
        const { service, repo } = build({
          hooks: { onApiKeyLifecycle: hook },
          repo: new MemoryApiKeyRepository()
        })
        const { record } = await service.issue({ label: 'ci', scopes: ['read'] })
        await Promise.resolve()
        expect(repo.rows.has(record.id)).toBe(true)
        expect(JSON.stringify(logged)).toContain('onApiKeyLifecycle')
        expect(JSON.stringify(logged)).not.toContain('sink down')
      }
    )

    it.each([[null], [{}]])(
      'is optional: with hooks %j nothing is announced and nothing fails',
      async (hooks) => {
        const { service } = build({ hooks, repo: new MemoryApiKeyRepository() })
        await expect(service.issue({ label: 'ci', scopes: ['read'] })).resolves.toBeDefined()
        await expect(service.rotate(KEY_ID, { overlapSeconds: 0 })).rejects.toBeDefined()
      }
    )
  })

  describe('list', () => {
    function rows(): AuthApiKey[] {
      const at = (day: number): Date => new Date(`2026-05-0${day}T00:00:00.000Z`)
      return [
        makeRow({ id: KEY_ID, label: 'a', createdAt: at(1), scopes: ['read'] }),
        makeRow({
          id: OTHER_ID,
          label: 'b',
          createdAt: at(2),
          scopes: ['operate'],
          revokedAt: at(3)
        }),
        makeRow({
          id: '5c0e8a27-61d3-4f95-b7a8-3d9e2c1f4b60',
          label: 'a',
          createdAt: at(4),
          scopes: ['operate'],
          expiresAt: at(5)
        })
      ]
    }

    /** A repository that applies none of the filters and returns every row, whatever it is asked. */
    class Ignoring extends ListingApiKeyRepository {
      override async list(): Promise<{ items: AuthApiKey[]; nextCursor: string | null }> {
        return { items: [...this.rows.values()], nextCursor: 'next' }
      }
    }

    it.each([
      ['active', ['a']],
      ['revoked', ['b']],
      ['expired', ['a']],
      ['all', ['a', 'b', 'a']]
    ])(
      'drops the rows whose state is not %s even when the repository returned them',
      async (state, labels) => {
        const { service } = build({ repo: new Ignoring(rows()) })
        const page = await service.list({ state: state as 'active', limit: 10 })
        expect(page.items.map((item) => item.label)).toEqual(labels)
        expect(page.items.every((item) => state === 'all' || item.state === state)).toBe(true)
      }
    )

    it('drops the rows that do not match the label or the scope', async () => {
      const { service } = build({ repo: new Ignoring(rows()) })
      const byLabel = await service.list({ state: 'all', label: 'b', limit: 10 })
      expect(byLabel.items.map((item) => item.id)).toEqual([OTHER_ID])
      const byScope = await service.list({ state: 'all', scope: 'read', limit: 10 })
      expect(byScope.items.map((item) => item.id)).toEqual([KEY_ID])
    })

    it('returns no more than the limit when the repository returns more, keeping its cursor', async () => {
      const { service } = build({ repo: new Ignoring(rows()) })
      const page = await service.list({ state: 'all', limit: 2 })
      expect(page.items.map((item) => item.id)).toEqual([KEY_ID, OTHER_ID])
      expect(page.nextCursor).toBe('next')
    })

    it('fills the limit with matching rows when the first rows returned do not match', async () => {
      const { service } = build({ repo: new Ignoring(rows()) })
      const page = await service.list({ state: 'all', label: 'b', limit: 1 })
      expect(page.items.map((item) => item.id)).toEqual([OTHER_ID])
    })
  })
})
