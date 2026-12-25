/**
 * Writing a handoff once and spending it on the first read.
 *
 * @layer Test
 */

import type { Logger } from '@nestjs/common'

import { sha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { AuthRedisService } from '../redis/auth-redis.service'
import type { HandoffRecord } from './oauth-handoff-record'
import { mintHandoff, redeemHandoff } from './oauth-handoff-store'

const RECORD: HandoffRecord = {
  v: 1,
  userId: 'u1',
  tenantId: 't1',
  provider: 'google',
  originHost: 'https://app.example.com',
  stateHash: 'a'.repeat(64),
  epoch: 3,
  created: false,
  oauthLogin: { linkedBySubject: true, emailClaimed: true }
}

function fixture() {
  const redis = {
    setIfAbsent: jest.fn().mockResolvedValue(true),
    getdel: jest.fn()
  }
  const logger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() }
  return {
    redis,
    deps: { redis, logger },
    logger
  }
}

async function codeOf(error: Promise<unknown>): Promise<string> {
  const caught = await error.then(
    () => null,
    (err: unknown) => err
  )
  expect(caught).toBeInstanceOf(AuthException)
  return ((caught as AuthException).getResponse() as { error: { code: string } }).error.code
}

describe('mintHandoff', () => {
  it.each([10, 120])('keeps the record for the %i seconds it is asked for', async (seconds) => {
    const { redis, deps } = fixture()

    await mintHandoff(deps, RECORD, seconds)

    expect((redis.setIfAbsent.mock.calls[0] as [string, string, number])[2]).toBe(seconds)
  })

  it('writes the record under oh:{sha256(code)} with the ttl, and answers a 64-hex code', async () => {
    const { redis, deps } = fixture()

    const code = await mintHandoff(deps, RECORD, 60)

    expect(code).toMatch(/^[0-9a-f]{64}$/)
    expect(redis.setIfAbsent).toHaveBeenCalledTimes(1)
    const [key, value, ttl] = redis.setIfAbsent.mock.calls[0] as [string, string, number]
    expect(key).toBe(`oh:${sha256(code)}`)
    expect(JSON.parse(value)).toEqual(RECORD)
    expect(ttl).toBe(60)
  })

  it('never lets the raw code into the store', async () => {
    const { redis, deps } = fixture()
    const code = await mintHandoff(deps, RECORD, 60)
    expect(JSON.stringify(redis.setIfAbsent.mock.calls)).not.toContain(code)
  })

  it('mints a different code each time', async () => {
    const { deps } = fixture()
    expect(await mintHandoff(deps, RECORD, 60)).not.toBe(await mintHandoff(deps, RECORD, 60))
  })

  it('refuses when the key already exists, so a code never overwrites another', async () => {
    const { redis, deps } = fixture()
    redis.setIfAbsent.mockResolvedValue(false)
    await expect(codeOf(mintHandoff(deps, RECORD, 60))).resolves.toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
  })

  it('lets a store failure through as it is', async () => {
    const { redis, deps } = fixture()
    const failure = new Error('redis down')
    redis.setIfAbsent.mockRejectedValue(failure)
    await expect(mintHandoff(deps, RECORD, 60)).rejects.toBe(failure)
  })
})

describe('redeemHandoff', () => {
  const CODE = 'c'.repeat(64)

  it('reads and deletes oh:{sha256(code)} in one step and answers the record', async () => {
    const { redis, deps } = fixture()
    redis.getdel.mockResolvedValue(JSON.stringify(RECORD))

    await expect(redeemHandoff(deps, CODE)).resolves.toEqual(RECORD)
    expect(redis.getdel).toHaveBeenCalledWith(`oh:${sha256(CODE)}`)
  })

  it.each([
    ['missing', null, 'invalid_or_expired'],
    ['not JSON', '{nope', 'unparseable'],
    ['not a record', JSON.stringify({ ...RECORD, extra: 1 }), 'malformed']
  ])(
    'refuses a record that is %s with oauth_failed and logs only the reason',
    async (_n, raw, reason) => {
      const { redis, deps, logger } = fixture()
      redis.getdel.mockResolvedValue(raw)

      await expect(codeOf(redeemHandoff(deps, CODE))).resolves.toBe(AUTH_ERROR_CODES.OAUTH_FAILED)
      expect(JSON.stringify(logger.warn.mock.calls)).toContain(reason)
      expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(CODE)
    }
  )

  it('lets a store failure through as it is', async () => {
    const { redis, deps } = fixture()
    const failure = new Error('redis down')
    redis.getdel.mockRejectedValue(failure)
    await expect(redeemHandoff(deps, CODE)).rejects.toBe(failure)
  })
})
