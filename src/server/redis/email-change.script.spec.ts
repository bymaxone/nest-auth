/// <reference path="../../../test/e2e/ioredis-mock.d.ts" />
/**
 * @fileoverview Tests for the three scripts that keep a pending address change and its account
 * index together, run on the in-memory Redis, and for how their replies are read.
 *
 * @layer Test
 */

import RedisMock from 'ioredis-mock'

import type { AuthRedisService } from './auth-redis.service'
import {
  CONSUME_EMAIL_CHANGE_SCRIPT,
  DROP_EMAIL_CHANGE_SCRIPT,
  STORE_EMAIL_CHANGE_SCRIPT,
  consumeEmailChange,
  dropEmailChange,
  indexValue,
  readIndexValue,
  storeEmailChange
} from './email-change.script'

/** A store that runs each script it is given on the in-memory Redis. */
function storeOver(redis: InstanceType<typeof RedisMock>): AuthRedisService {
  const run = (script: string, keys: string[], args: string[]): Promise<unknown> =>
    redis.eval(script, keys.length, ...keys, ...args)
  return { eval: run } as Partial<AuthRedisService> as AuthRedisService
}

const INDEX = 'ecu:account'
const FIELDS = {
  newEmail: 'new@example.com',
  requestedAt: '2030-01-01T00:00:00.000Z',
  expiresAt: '2030-01-01T01:00:00.000Z',
  sentCount: 1,
  lastSentAt: '2030-01-01T00:00:00.000Z'
}
const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

describe('index value', () => {
  it('leads with the hash of the token and carries the fields after a newline', () => {
    const value = indexValue(HASH_A, FIELDS)

    expect(value.startsWith(`${HASH_A}\n`)).toBe(true)
    expect(readIndexValue(value)).toEqual({ tokenHash: HASH_A, ...FIELDS })
  })

  it.each([
    ['not a value of the shape', 'plain'],
    ['a hash with no fields', `${HASH_A}\n`],
    ['fields that are not JSON', `${HASH_A}\n{`],
    ['fields that are not an object', `${HASH_A}\n[]`],
    ['a newEmail that is not a string', `${HASH_A}\n${JSON.stringify({ ...FIELDS, newEmail: 1 })}`],
    [
      'a sentCount that is not an integer',
      `${HASH_A}\n${JSON.stringify({ ...FIELDS, sentCount: 1.5 })}`
    ],
    ['a hash that is not 64 hex characters', `short\n${JSON.stringify(FIELDS)}`],
    ['a hash with something before it', `x${HASH_A}\n${JSON.stringify(FIELDS)}`],
    ['a hash with something after it', `${HASH_A}x\n${JSON.stringify(FIELDS)}`],
    ['fields that are JSON null', `${HASH_A}\nnull`]
  ])('reads %s as nothing', (_name, raw) => {
    expect(readIndexValue(raw)).toBeNull()
  })
})

describe('STORE_EMAIL_CHANGE_SCRIPT', () => {
  let redis: InstanceType<typeof RedisMock>
  let port = 7600

  beforeEach(() => {
    redis = new RedisMock({ port: port++ })
  })

  afterEach(() => redis?.disconnect())

  /** Stores the change `hash`, having read `superseded` in the index. */
  const store = (
    hash: string,
    superseded: { raw: string; tokenHash: string } | null,
    ttl = 3600
  ): Promise<boolean> =>
    storeEmailChange(storeOver(redis), {
      indexKey: INDEX,
      tokenHash: hash,
      record: `record-${hash}`,
      index: indexValue(hash, FIELDS),
      ttl,
      superseded
    })

  // Scenario: nothing pending. Expected: the record and the index are written with the one lifetime.
  it('writes the record and the index with one lifetime when nothing is pending', async () => {
    await expect(store(HASH_A, null)).resolves.toBe(true)

    await expect(redis.get(`ec:${HASH_A}`)).resolves.toBe(`record-${HASH_A}`)
    await expect(redis.get(INDEX)).resolves.toBe(indexValue(HASH_A, FIELDS))
    await expect(redis.ttl(`ec:${HASH_A}`)).resolves.toBe(3600)
    await expect(redis.ttl(INDEX)).resolves.toBe(3600)
  })

  // Scenario: a pending change the caller read. Expected: its record is gone and the index names the new one.
  it('removes the superseded record and points the index at the new one', async () => {
    await store(HASH_A, null)
    const raw = (await redis.get(INDEX)) as string

    await expect(store(HASH_B, { raw, tokenHash: HASH_A })).resolves.toBe(true)

    await expect(redis.get(`ec:${HASH_A}`)).resolves.toBeNull()
    await expect(redis.get(`ec:${HASH_B}`)).resolves.toBe(`record-${HASH_B}`)
    expect(readIndexValue((await redis.get(INDEX)) as string)?.tokenHash).toBe(HASH_B)
  })

  // Scenario: a newer request landed after the caller read the index. Expected: nothing is written.
  it('writes nothing when the index no longer holds what the caller read', async () => {
    await store(HASH_A, null)
    const stale = (await redis.get(INDEX)) as string
    await store(HASH_B, { raw: stale, tokenHash: HASH_A })

    await expect(store('c'.repeat(64), { raw: stale, tokenHash: HASH_A })).resolves.toBe(false)

    await expect(redis.get(`ec:${'c'.repeat(64)}`)).resolves.toBeNull()
    await expect(redis.get(`ec:${HASH_B}`)).resolves.toBe(`record-${HASH_B}`)
    expect(readIndexValue((await redis.get(INDEX)) as string)?.tokenHash).toBe(HASH_B)
  })

  // Scenario: the caller read no index, one appeared meanwhile. Expected: refused, so the new request does not leave the other token alive.
  it('refuses a write over an index that appeared after the caller found none', async () => {
    await store(HASH_A, null)

    await expect(store(HASH_B, null)).resolves.toBe(false)

    await expect(redis.get(`ec:${HASH_B}`)).resolves.toBeNull()
    await expect(redis.get(`ec:${HASH_A}`)).resolves.toBe(`record-${HASH_A}`)
  })

  // Scenario: an index that does not read as a value of the shape. Expected: it is replaced, naming no record to delete.
  it('replaces an index that names no record', async () => {
    await redis.set(INDEX, 'garbage')

    await expect(store(HASH_B, { raw: 'garbage', tokenHash: '' })).resolves.toBe(true)

    expect(readIndexValue((await redis.get(INDEX)) as string)?.tokenHash).toBe(HASH_B)
  })

  // Scenario: Redis at noeviction refuses a script at its first write that may take memory, and lets one that has written run on.
  // Expected: when a record is superseded the first write the script makes is the DEL, which takes none; a SET never leads.
  it('makes a DEL its first write when it supersedes a record, and a SET never leads', () => {
    const writes = [...STORE_EMAIL_CHANGE_SCRIPT.matchAll(/redis\.call\('(DEL|SET)'/g)].map(
      (match) => match[1]
    )

    expect(writes).toEqual(['DEL', 'SET', 'SET'])
  })
})

describe('CONSUME_EMAIL_CHANGE_SCRIPT', () => {
  let redis: InstanceType<typeof RedisMock>
  let port = 7700

  beforeEach(() => {
    redis = new RedisMock({ port: port++ })
  })

  afterEach(() => redis?.disconnect())

  /** Consumes `hash`, having read `record` under it. */
  const consume = (hash: string, record: string): Promise<boolean> =>
    consumeEmailChange(storeOver(redis), { tokenHash: hash, record, indexKey: INDEX })

  // Scenario: the token, as the caller read it, and the index that names it. Expected: both go.
  it('removes the record and the index that names it', async () => {
    await redis.set(`ec:${HASH_A}`, 'record')
    await redis.set(INDEX, indexValue(HASH_A, FIELDS))

    await expect(consume(HASH_A, 'record')).resolves.toBe(true)

    await expect(redis.get(`ec:${HASH_A}`)).resolves.toBeNull()
    await expect(redis.get(INDEX)).resolves.toBeNull()
  })

  // Scenario: a token from before the index existed. Expected: it is consumed, and no index is touched or needed.
  it('consumes a record that has no index', async () => {
    await redis.set(`ec:${HASH_A}`, 'record')

    await expect(consume(HASH_A, 'record')).resolves.toBe(true)

    await expect(redis.get(`ec:${HASH_A}`)).resolves.toBeNull()
  })

  // Scenario: a replacement landed between the read and the consume, so the index names another token. Expected: the other token and the index stay.
  it('leaves an index that names another token', async () => {
    await redis.set(`ec:${HASH_A}`, 'record')
    await redis.set(`ec:${HASH_B}`, 'newer')
    await redis.set(INDEX, indexValue(HASH_B, FIELDS))

    await expect(consume(HASH_A, 'record')).resolves.toBe(true)

    await expect(redis.get(`ec:${HASH_B}`)).resolves.toBe('newer')
    expect(readIndexValue((await redis.get(INDEX)) as string)?.tokenHash).toBe(HASH_B)
  })

  // Scenario: the record is no longer what the caller read. Expected: it is not consumed, so one of two confirms wins.
  it.each([
    ['gone', null],
    ['replaced', 'other']
  ])('consumes nothing when the record is %s', async (_name, held) => {
    if (held !== null) await redis.set(`ec:${HASH_A}`, held)
    await redis.set(INDEX, indexValue(HASH_A, FIELDS))

    await expect(consume(HASH_A, 'record')).resolves.toBe(false)

    await expect(redis.get(`ec:${HASH_A}`)).resolves.toBe(held)
    await expect(redis.get(INDEX)).resolves.toBe(indexValue(HASH_A, FIELDS))
  })

  // Scenario: an index that is not a value of the shape. Expected: it is not matched, so it is left.
  it('leaves an index that names no token', async () => {
    await redis.set(`ec:${HASH_A}`, 'record')
    await redis.set(INDEX, 'garbage')

    await expect(consume(HASH_A, 'record')).resolves.toBe(true)

    await expect(redis.get(INDEX)).resolves.toBe('garbage')
  })

  // Scenario: a first write the store may refuse. Expected: the script opens with a DEL, which takes no memory.
  it('opens with a DEL as its first write', () => {
    const writes = [...CONSUME_EMAIL_CHANGE_SCRIPT.matchAll(/redis\.call\('(DEL|SET)'/g)].map(
      (match) => match[1]
    )

    expect(writes[0]).toBe('DEL')
  })
})

describe('DROP_EMAIL_CHANGE_SCRIPT', () => {
  let redis: InstanceType<typeof RedisMock>
  let port = 7800

  beforeEach(() => {
    redis = new RedisMock({ port: port++ })
  })

  afterEach(() => redis?.disconnect())

  const drop = (raw: string, hash: string): Promise<boolean> =>
    dropEmailChange(storeOver(redis), { indexKey: INDEX, tokenHash: hash, rawIndex: raw })

  // Scenario: a pair the read found stale. Expected: the record and the index go.
  it('removes the record and the index it was shown', async () => {
    const raw = indexValue(HASH_A, FIELDS)
    await redis.set(`ec:${HASH_A}`, 'record')
    await redis.set(INDEX, raw)

    await expect(drop(raw, HASH_A)).resolves.toBe(true)

    await expect(redis.get(`ec:${HASH_A}`)).resolves.toBeNull()
    await expect(redis.get(INDEX)).resolves.toBeNull()
  })

  // Scenario: a new request replaced the index while the read was deciding. Expected: nothing is removed.
  it('removes nothing when the index is no longer the one it was shown', async () => {
    const shown = indexValue(HASH_A, FIELDS)
    await redis.set(`ec:${HASH_B}`, 'newer')
    await redis.set(INDEX, indexValue(HASH_B, FIELDS))

    await expect(drop(shown, HASH_A)).resolves.toBe(false)

    await expect(redis.get(`ec:${HASH_B}`)).resolves.toBe('newer')
    expect(readIndexValue((await redis.get(INDEX)) as string)?.tokenHash).toBe(HASH_B)
  })

  // Scenario: the record is already gone (expired first). Expected: the stale index goes alone.
  it('removes an index whose record is already gone', async () => {
    const raw = indexValue(HASH_A, FIELDS)
    await redis.set(INDEX, raw)

    await expect(drop(raw, HASH_A)).resolves.toBe(true)

    await expect(redis.get(INDEX)).resolves.toBeNull()
  })

  it('opens with a DEL as its first write', () => {
    const writes = [...DROP_EMAIL_CHANGE_SCRIPT.matchAll(/redis\.call\('(DEL|SET)'/g)].map(
      (match) => match[1]
    )

    expect(writes[0]).toBe('DEL')
  })
})
