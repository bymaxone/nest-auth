/**
 * @fileoverview The read side of the key service: `list` pages the keys with the state each is in
 * at the service clock, `get` reads one, and neither hands back a digest or a secret.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { ApiKeyService } from './api-key.service'
import {
  FakeClock,
  LimitingApiKeyRepository,
  ListingApiKeyRepository,
  NOW,
  makeOptions,
  makeRow
} from './__tests__/api-key-fixtures'
import type { IssuedApiKey, ListApiKeysParams } from './api-key.service'
import type { AuthApiKey } from '../interfaces/api-key-repository.interface'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const DAY = 86_400_000

const ACTIVE = makeRow({ id: id(1), createdAt: new Date(NOW.getTime() - 5 * DAY) })
const EXPIRED = makeRow({
  id: id(2),
  createdAt: new Date(NOW.getTime() - 4 * DAY),
  expiresAt: new Date(NOW.getTime() - DAY)
})
const REVOKED = makeRow({
  id: id(3),
  createdAt: new Date(NOW.getTime() - 3 * DAY),
  revokedAt: new Date(NOW.getTime() - 2 * DAY)
})
const REVOKED_AND_EXPIRED = makeRow({
  id: id(4),
  createdAt: new Date(NOW.getTime() - 2 * DAY),
  revokedAt: new Date(NOW.getTime() - 2 * DAY),
  expiresAt: new Date(NOW.getTime() - DAY)
})

function build(rows: AuthApiKey[] = [ACTIVE, EXPIRED, REVOKED, REVOKED_AND_EXPIRED]): {
  service: ApiKeyService
  repo: ListingApiKeyRepository
  clock: FakeClock
} {
  const repo = new ListingApiKeyRepository(rows.map((row) => ({ ...row })))
  const clock = new FakeClock()
  return { service: new ApiKeyService(repo, clock, makeOptions(), hooksRefOf(null)), repo, clock }
}

async function refusal(promise: Promise<unknown>): Promise<AuthException> {
  const error: unknown = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(error).toBeInstanceOf(AuthException)
  return error as AuthException
}

describe('ApiKeyService.list', () => {
  it('answers feature_not_configured with 501 when the repository has no list', async () => {
    const service = new ApiKeyService(
      new LimitingApiKeyRepository([makeRow()]),
      new FakeClock(),
      makeOptions(),
      hooksRefOf(null)
    )
    const error = await refusal(service.list({}))
    expect(error.getStatus()).toBe(501)
    expect(error.getResponse()).toMatchObject({
      error: { code: AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED }
    })
  })

  it('lists only active keys by default, newest first, each with its state', async () => {
    const { service } = build()
    const page = await service.list({})
    expect(page.items.map((k) => [k.id, k.state])).toEqual([[id(1), 'active']])
    expect(page.nextCursor).toBeNull()
  })

  it('calls a key still inside its rotation overlap active, and names the key it replaced', async () => {
    const { service, repo } = build([ACTIVE])
    const rotated = await service.rotate(ACTIVE.id, { overlapSeconds: 3600 })
    const page = await service.list({})
    expect(page.items.map((k) => [k.id, k.state])).toEqual([
      [rotated.record.id, 'active'],
      [ACTIVE.id, 'active']
    ])
    expect(rotated.record.rotatedFromId).toBe(ACTIVE.id)
    expect(repo.rows.get(rotated.record.id)?.rotatedFromId).toBe(ACTIVE.id)
  })

  it('records no provenance when a caller hands issue a second argument', async () => {
    const { service, repo } = build()
    const issue = service.issue.bind(service) as (...args: unknown[]) => Promise<IssuedApiKey>
    const issued = await issue({ label: 'ci', scopes: ['read'] }, 'not-a-uuid')
    expect(issued.record.rotatedFromId).toBeUndefined()
    expect(repo.rows.get(issued.record.id)?.rotatedFromId).toBeUndefined()
  })

  it('leaves a revoked key out of state expired even when its expiry has also passed', async () => {
    const { service } = build()
    const expired = await service.list({ state: 'expired' })
    expect(expired.items.map((k) => k.id)).toEqual([id(2)])
    const revoked = await service.list({ state: 'revoked' })
    expect(revoked.items.map((k) => [k.id, k.state])).toEqual([
      [id(4), 'revoked'],
      [id(3), 'revoked']
    ])
  })

  it('judges the state at the service clock, not the repository clock', async () => {
    const { service, clock } = build()
    clock.current = new Date(NOW.getTime() + 400 * DAY)
    expect((await service.list({ state: 'active' })).items.map((k) => k.id)).toEqual([id(1)])
    const row = makeRow({ id: id(9), expiresAt: new Date(NOW.getTime() + DAY) })
    const later = build([row])
    later.clock.current = new Date(NOW.getTime() + 2 * DAY)
    expect((await later.service.list({ state: 'expired' })).items.map((k) => k.id)).toEqual([id(9)])
  })

  it('lists every state with state all and passes the filters to the repository', async () => {
    const { service, repo } = build()
    const page = await service.list({ state: 'all', label: 'automation', scope: 'read', limit: 10 })
    expect(page.items.map((k) => k.state)).toEqual(['revoked', 'revoked', 'expired', 'active'])
    expect(repo.queries.at(-1)).toEqual({
      state: 'all',
      now: NOW,
      label: 'automation',
      scope: 'read',
      limit: 10
    })
  })

  it('lists the active keys when called with no arguments at all', async () => {
    const { service } = build()
    expect((await service.list()).items.map((k) => k.id)).toEqual([id(1)])
  })

  it('asks for 25 keys when no limit is given', async () => {
    const { service, repo } = build()
    await service.list({})
    expect(repo.queries.at(-1)?.limit).toBe(25)
  })

  it('pages with the cursor the repository returned, without a repeat or a gap', async () => {
    const { service } = build()
    const first = await service.list({ state: 'all', limit: 3 })
    expect(first.items.map((k) => k.id)).toEqual([id(4), id(3), id(2)])
    expect(first.nextCursor).not.toBeNull()
    const second = await service.list({
      state: 'all',
      limit: 3,
      cursor: first.nextCursor as string
    })
    expect(second.items.map((k) => k.id)).toEqual([id(1)])
    expect(second.nextCursor).toBeNull()
  })

  it('passes a cursor through untouched and lets the repository restart a foreign one', async () => {
    const { service, repo } = build()
    const first = await service.list({ state: 'all', limit: 1 })
    const foreign = await service.list({ state: 'active', cursor: first.nextCursor as string })
    expect(repo.queries.at(-1)?.cursor).toBe(first.nextCursor)
    expect(foreign.items.map((k) => k.id)).toEqual([id(1)])
    const malformed = await service.list({ state: 'all', cursor: '%%%', limit: 1 })
    expect(malformed.items.map((k) => k.id)).toEqual([id(4)])
  })

  it.each<[string, Record<string, unknown>, string, string]>([
    ['a limit of 0', { limit: 0 }, 'limit', 'limit must be an integer from 1 to 100'],
    ['a limit over 100', { limit: 101 }, 'limit', 'limit must be an integer from 1 to 100'],
    ['a fractional limit', { limit: 1.5 }, 'limit', 'limit must be an integer from 1 to 100'],
    ['a string limit', { limit: '5' }, 'limit', 'limit must be an integer from 1 to 100'],
    [
      'an unknown state',
      { state: 'gone' },
      'state',
      'state must be active, expired, revoked or all'
    ],
    [
      'an empty label',
      { label: '' },
      'label',
      'label must be 1 to 128 characters with no control characters'
    ],
    [
      'a label over 128 characters',
      { label: 'x'.repeat(129) },
      'label',
      'label must be 1 to 128 characters with no control characters'
    ],
    ['an empty scope', { scope: '' }, 'scope', 'scope must be 1 to 128 characters'],
    [
      'a scope over 128 characters',
      { scope: 's'.repeat(129) },
      'scope',
      'scope must be 1 to 128 characters'
    ],
    ['a non-string cursor', { cursor: 5 }, 'cursor', 'cursor must be 1 to 1024 characters'],
    ['an empty cursor', { cursor: '' }, 'cursor', 'cursor must be 1 to 1024 characters'],
    [
      'a cursor over 1024 characters',
      { cursor: 'c'.repeat(1025) },
      'cursor',
      'cursor must be 1 to 1024 characters'
    ]
  ])(
    'refuses %s with auth.validation naming the field and reads nothing',
    async (_name, params, field, message) => {
      const { service, repo } = build()
      const error = await refusal(service.list(params as ListApiKeysParams))
      expect(error.getResponse()).toMatchObject({
        error: { code: AUTH_ERROR_CODES.VALIDATION, details: [{ field, message }] }
      })
      expect(repo.queries).toEqual([])
    }
  )

  it('accepts a scope of 128 characters and a cursor of 1024', async () => {
    const { service, repo } = build()
    await service.list({ scope: 's'.repeat(128), cursor: 'c'.repeat(1024) })
    expect(repo.queries.at(-1)).toMatchObject({ scope: 's'.repeat(128), cursor: 'c'.repeat(1024) })
  })

  it('calls a key expired at the very instant of its expiry', async () => {
    const { service } = build([makeRow({ id: id(7), expiresAt: NOW })])
    expect((await service.get(id(7))).state).toBe('expired')
    const before = build([makeRow({ id: id(8), expiresAt: new Date(NOW.getTime() + 1) })])
    expect((await before.service.get(id(8))).state).toBe('active')
  })

  it('accepts a limit of exactly 1 and exactly 100', async () => {
    const { service, repo } = build()
    await service.list({ limit: 1 })
    await service.list({ limit: 100 })
    expect(repo.queries.map((q) => q.limit)).toEqual([1, 100])
  })

  it('never carries a digest or a secret on a listed key', async () => {
    const { service } = build()
    const page = await service.list({ state: 'all' })
    expect(JSON.stringify(page)).not.toContain(ACTIVE.digest)
    for (const item of page.items) expect(Object.keys(item)).not.toContain('digest')
  })
})

describe('ApiKeyService.get', () => {
  it('reads one key with its state and without its digest', async () => {
    const { service } = build()
    const key = await service.get(id(2))
    expect(key).toMatchObject({ id: id(2), state: 'expired' })
    expect(Object.keys(key)).not.toContain('digest')
  })

  it('answers api_key_not_found for a missing key and for an id that is not a UUID', async () => {
    const { service, repo } = build()
    for (const missing of [id(99), 'not-a-uuid']) {
      const error = await refusal(service.get(missing))
      expect(error.getResponse()).toMatchObject({
        error: { code: AUTH_ERROR_CODES.API_KEY_NOT_FOUND }
      })
    }
    expect(repo.calls.filter((c) => c === 'findById')).toHaveLength(1)
  })
})

describe('plaintext', () => {
  it('is returned by issue and rotate and by nothing that reads', async () => {
    const { service } = build([ACTIVE])
    const issued = await service.issue({ label: 'ci', scopes: ['read'] })
    const rotated = await service.rotate(ACTIVE.id, { overlapSeconds: 60 })
    expect(typeof issued.key).toBe('string')
    expect(typeof rotated.key).toBe('string')
    const read = JSON.stringify([
      await service.list({ state: 'all' }),
      await service.get(issued.record.id)
    ])
    expect(read).not.toContain(issued.key)
    expect(read).not.toContain(rotated.key)
  })
})
