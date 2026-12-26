/**
 * @fileoverview Tests for the workspace invitation store over an in-memory Redis: the record, the
 * index compare-and-set, the pending set and what a foreign value under a key reads as.
 *
 * @layer Test
 */

/// <reference path="../../../test/e2e/ioredis-mock.d.ts" />

import type { Redis } from 'ioredis'
import RedisMock from 'ioredis-mock'

import { WORKSPACE_REF, workspaceOptions } from './__tests__/workspace-service-harness'
import { WorkspaceInvitationStore } from './workspace-invitation.store'
import { invitationIndexKey, invitationSetKey } from '../constants/workspace-invitation-keys'
import type {
  MemberInvitationRecord,
  StoredWorkspaceInvitation
} from '../interfaces/workspace-invitation.interface'
import { AuthRedisService } from '../redis/auth-redis.service'

let port = 44_000
const EMAIL = 'a@example.com'

function record(overrides: Partial<MemberInvitationRecord> = {}): MemberInvitationRecord {
  return {
    kind: 'member',
    email: EMAIL,
    role: 'viewer',
    tenantId: 't1',
    workspaceId: 'w1',
    inviterUserId: 'u1',
    createdAt: '2026-01-10T12:00:00.000Z',
    resendCount: 0,
    ...overrides
  }
}

function build(): { store: WorkspaceInvitationStore; redis: AuthRedisService; hmacKey: string } {
  const options = workspaceOptions()
  const redis = new AuthRedisService(
    new RedisMock({ port: (port += 1) }) as Partial<Redis> as Redis,
    options
  )
  return { store: new WorkspaceInvitationStore(redis, options), redis, hmacKey: options.hmacKey }
}

/** Publishes under the key the address's index holds now, as a writer that has just read it. */
async function put(
  store: WorkspaceInvitationStore,
  key: string,
  rec: StoredWorkspaceInvitation,
  ttl: number,
  limit = 0
): Promise<'published' | 'lost' | 'full'> {
  const current = await store.readByEmail(WORKSPACE_REF, rec.email)
  return store.publish(WORKSPACE_REF, rec.email, key, rec, ttl, limit, current?.key ?? null)
}

describe('WorkspaceInvitationStore', () => {
  describe('publish', () => {
    it.each([
      ['1', 'published'],
      ['2', 'full'],
      ['0', 'lost']
    ])('reads the outcome a client answers as the string %s', async (reply, outcome) => {
      const { store, redis } = build()
      jest.spyOn(redis, 'eval').mockResolvedValue(reply)

      await expect(
        store.publish(WORKSPACE_REF, EMAIL, 'winv:h1', record(), 300, 0, null)
      ).resolves.toBe(outcome)
    })

    it('writes the record, points the index at it and lists it, all with the given lifetime', async () => {
      const { store, redis, hmacKey } = build()

      expect(await put(store, 'winv:h1', record(), 300)).toBe('published')

      expect(await store.readByHash('h1')).toEqual(record())
      expect(await redis.ttl('winv:h1')).toBe(300)
      expect(await redis.ttl(invitationIndexKey('t1', 'w1', EMAIL, hmacKey))).toBe(300)
      expect(await redis.smembers(invitationSetKey('t1', 'w1', hmacKey))).toEqual(['winv:h1'])
      expect(await redis.ttl(invitationSetKey('t1', 'w1', hmacKey))).toBe(300)
      expect(await store.readByEmail(WORKSPACE_REF, EMAIL)).toEqual({
        key: 'winv:h1',
        record: record()
      })
    })

    it('retires the record it replaces, in the same step', async () => {
      const { store, redis } = build()
      await put(store, 'winv:old', record(), 300)

      expect(await put(store, 'winv:new', record({ resendCount: 1 }), 300)).toBe('published')

      expect(await redis.get('winv:old')).toBeNull()
      expect((await store.pending(WORKSPACE_REF)).map((p) => p.key)).toEqual(['winv:new'])
      expect((await store.readByEmail(WORKSPACE_REF, EMAIL))?.key).toBe('winv:new')
    })

    it('replaces an index whose record is already gone', async () => {
      const { store, redis } = build()
      await put(store, 'winv:old', record(), 300)
      await redis.del('winv:old')

      expect(await put(store, 'winv:new', record(), 300)).toBe('published')

      expect((await store.pending(WORKSPACE_REF)).map((p) => p.key)).toEqual(['winv:new'])
    })

    it('writes nothing when the index no longer holds the key the writer read', async () => {
      const { store, redis } = build()
      await put(store, 'winv:a', record(), 300)

      expect(
        await store.publish(WORKSPACE_REF, EMAIL, 'winv:b', record(), 300, 0, 'winv:stale')
      ).toBe('lost')
      expect(await store.publish(WORKSPACE_REF, EMAIL, 'winv:b', record(), 300, 0, null)).toBe(
        'lost'
      )

      expect(await redis.get('winv:b')).toBeNull()
      expect((await store.readByEmail(WORKSPACE_REF, EMAIL))?.key).toBe('winv:a')
      expect((await store.pending(WORKSPACE_REF)).map((p) => p.key)).toEqual(['winv:a'])
    })

    it('writes nothing when a key is expected and the address has no index', async () => {
      const { store, redis } = build()

      expect(
        await store.publish(WORKSPACE_REF, EMAIL, 'winv:b', record(), 300, 0, 'winv:gone')
      ).toBe('lost')

      expect(await redis.get('winv:b')).toBeNull()
    })

    it('keeps one address in one workspace apart from the same address elsewhere', async () => {
      const { store } = build()
      await put(store, 'winv:a', record(), 300)

      expect(await store.readByEmail({ tenantId: 't1', workspaceId: 'w2' }, EMAIL)).toBeNull()
      expect(await store.readByEmail({ tenantId: 't2', workspaceId: 'w1' }, EMAIL)).toBeNull()
    })
  })

  describe('publish with a limit', () => {
    it('lists while under the limit and refuses at it, leaving nothing and the index as it was', async () => {
      const { store, redis } = build()
      await put(store, 'winv:a', record(), 300, 2)
      await put(store, 'winv:b', record({ email: 'b@example.com' }), 300, 2)

      expect(await put(store, 'winv:c', record({ email: 'c@example.com' }), 300, 2)).toBe('full')

      expect(await redis.get('winv:c')).toBeNull()
      expect(await store.readByEmail(WORKSPACE_REF, 'c@example.com')).toBeNull()
      expect((await store.pending(WORKSPACE_REF)).map((p) => p.key).sort()).toEqual([
        'winv:a',
        'winv:b'
      ])
    })

    it('does not count a member whose record has expired', async () => {
      const { store, redis } = build()
      await put(store, 'winv:dead', record(), 300, 1)
      await redis.del('winv:dead')

      expect(await put(store, 'winv:live', record({ email: 'b@example.com' }), 300, 1)).toBe(
        'published'
      )
    })

    it('keeps an expired record in the count', async () => {
      const { store, redis } = build()
      expect(await store.countPending(WORKSPACE_REF)).toBe(0)

      await put(store, 'winv:a', record(), 300)
      await put(store, 'winv:b', record({ email: 'b@example.com' }), 300)
      await put(store, 'winv:c', record({ email: 'c@example.com' }), 1)
      await redis.del('winv:c')

      expect(await store.countPending(WORKSPACE_REF)).toBe(3)
    })

    // Scenario: the count is read from the index set alone. Expected: one script issuing SCARD only, over that one key and no ARGV.
    it('counts through one SCARD script over the index key with no argument', async () => {
      const { store, redis, hmacKey } = build()
      const spy = jest.spyOn(redis, 'eval')

      await store.countPending(WORKSPACE_REF)

      expect(spy).toHaveBeenCalledTimes(1)
      const call: readonly unknown[] = spy.mock.calls[0] ?? []
      const [script, keys, args] = call
      const commands = [...String(script).matchAll(/redis\.call\(\s*'([A-Za-z]+)'/g)].map(
        (match) => match[1]
      )
      expect(commands).toEqual(['SCARD'])
      expect(keys).toEqual([invitationSetKey('t1', 'w1', hmacKey)])
      expect(args).toEqual([])
    })

    it('reads the set only when there is a limit to count against', async () => {
      const { store } = build()
      const read = jest.spyOn(store, 'pending')

      await put(store, 'winv:a', record(), 300)
      expect(read).not.toHaveBeenCalled()

      await put(store, 'winv:b', record({ email: 'b@example.com' }), 300, 5)
      expect(read).toHaveBeenCalledTimes(1)
    })

    it('has no limit when none is given', async () => {
      const { store } = build()

      for (const email of ['a', 'b', 'c']) {
        expect(
          await put(store, `winv:${email}`, record({ email: `${email}@example.com` }), 300)
        ).toBe('published')
      }
    })
  })

  it.each([
    ['absent', null],
    ['not JSON', 'not json'],
    ['not an object', '"text"'],
    ['null', 'null'],
    ['missing a field', JSON.stringify({ ...record(), role: undefined })],
    ['a wrong field type', JSON.stringify({ ...record(), resendCount: '0' })]
  ])('reads a value that is %s as no record', async (_name, raw) => {
    const { store, redis } = build()
    if (raw !== null) await redis.set('winv:h1', raw)

    expect(await store.readByHash('h1')).toBeNull()
  })

  describe('record kinds', () => {
    const bootstrap = {
      kind: 'bootstrap',
      email: EMAIL,
      role: 'owner',
      tenantId: 't1',
      workspaceId: 'w1',
      createdAt: '2026-01-10T12:00:00.000Z',
      resendCount: 0,
      workspaceName: 'Acme'
    }

    it('reads a bootstrap record, and keeps its kind', async () => {
      const { store, redis } = build()
      await redis.set('winv:h1', JSON.stringify(bootstrap))

      expect(await store.readByHash('h1')).toEqual(bootstrap)
    })

    it.each([
      ['a member record with a workspace name', { ...record(), workspaceName: 'Acme' }],
      ['a member record with no inviter', { ...record(), inviterUserId: undefined }],
      ['a member record whose inviter is not a string', { ...record(), inviterUserId: 7 }],
      ['a bootstrap record with an inviter', { ...bootstrap, inviterUserId: 'u1' }],
      ['a bootstrap record with no name', { ...bootstrap, workspaceName: undefined }],
      ['a bootstrap record whose name is blank', { ...bootstrap, workspaceName: '   ' }],
      ['a bootstrap record whose name is not trimmed', { ...bootstrap, workspaceName: ' Acme' }],
      [
        'a bootstrap record whose name has a control character',
        { ...bootstrap, workspaceName: 'A\u0007b' }
      ],
      [
        'a bootstrap record whose name is over 120 code points',
        { ...bootstrap, workspaceName: 'x'.repeat(121) }
      ],
      ['a record with no kind', { ...record(), kind: undefined }],
      ['a record of another kind', { ...record(), kind: 'platform' }]
    ])('reads %s as no record', async (_name, value) => {
      const { store, redis } = build()
      await redis.set('winv:h1', JSON.stringify(value))

      expect(await store.readByHash('h1')).toBeNull()
    })

    it('accepts a bootstrap name of exactly 120 code points', async () => {
      const { store, redis } = build()
      const name = '\u{1F600}'.repeat(120)
      await redis.set('winv:h1', JSON.stringify({ ...bootstrap, workspaceName: name }))

      expect((await store.readByHash('h1'))?.kind).toBe('bootstrap')
    })
  })

  it.each(['email', 'role', 'tenantId', 'workspaceId', 'inviterUserId', 'createdAt'])(
    'refuses a record whose %s is not a string',
    async (field) => {
      const { store, redis } = build()
      await redis.set('winv:h1', JSON.stringify({ ...record(), [field]: 7 }))

      expect(await store.readByHash('h1')).toBeNull()
    }
  )

  it('names nothing for an address with no index', async () => {
    const { store } = build()

    expect(await store.readByEmail(WORKSPACE_REF, EMAIL)).toBeNull()
  })

  it('names the key alone when the record behind the index is gone', async () => {
    const { store, redis } = build()
    await put(store, 'winv:h1', record(), 300)
    await redis.del('winv:h1')

    expect(await store.readByEmail(WORKSPACE_REF, EMAIL)).toEqual({ key: 'winv:h1', record: null })
  })

  describe('remove', () => {
    it('deletes the record, its place in the set and the index that names it', async () => {
      const { store } = build()
      await put(store, 'winv:h1', record(), 300)

      await store.remove(WORKSPACE_REF, EMAIL, 'winv:h1')

      expect(await store.readByHash('h1')).toBeNull()
      expect(await store.pending(WORKSPACE_REF)).toEqual([])
      expect(await store.readByEmail(WORKSPACE_REF, EMAIL)).toBeNull()
    })

    it('leaves an index that already names a newer record', async () => {
      const { store } = build()
      await put(store, 'winv:old', record(), 300)
      await put(store, 'winv:new', record(), 300)

      await store.remove(WORKSPACE_REF, EMAIL, 'winv:old')

      expect((await store.readByEmail(WORKSPACE_REF, EMAIL))?.key).toBe('winv:new')
      expect((await store.pending(WORKSPACE_REF)).map((p) => p.key)).toEqual(['winv:new'])
    })
  })

  describe('pending', () => {
    it('lists live records with their remaining lifetime and drops members whose record is gone', async () => {
      const { store, redis, hmacKey } = build()
      await put(store, 'winv:live', record(), 300)
      await put(store, 'winv:dead', record({ email: 'b@example.com' }), 300)
      await redis.del('winv:dead')
      const prune = jest.spyOn(redis, 'pruneDeadMembers')

      const pending = await store.pending(WORKSPACE_REF)

      expect(prune).toHaveBeenCalledWith(invitationSetKey('t1', 'w1', hmacKey), ['winv:dead'])
      expect(pending).toEqual([{ key: 'winv:live', record: record(), ttlSeconds: 300 }])
      expect(await redis.smembers(invitationSetKey('t1', 'w1', hmacKey))).toEqual(['winv:live'])
    })

    it('asks to prune nothing when every member is live', async () => {
      const { store, redis, hmacKey } = build()
      await put(store, 'winv:live', record(), 300)
      const prune = jest.spyOn(redis, 'pruneDeadMembers')

      await store.pending(WORKSPACE_REF)

      expect(prune).toHaveBeenCalledWith(invitationSetKey('t1', 'w1', hmacKey), [])
    })

    it('lists nothing for a workspace with no invitations', async () => {
      const { store } = build()

      expect(await store.pending(WORKSPACE_REF)).toEqual([])
    })
  })
})
