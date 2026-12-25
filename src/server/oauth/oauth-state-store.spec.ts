/**
 * Reading the state of a flow, bound to a cookie or to a central origin.
 *
 * @layer Test
 */

import type { Logger } from '@nestjs/common'

import { sha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { partial } from './__tests__/partial'
import { consumeCentralState, consumeState, type OAuthStateDeps } from './oauth-state-store'

const STATE = 's'.repeat(64)
const RECORD = { provider: 'google', tenantId: 't1', codeVerifier: 'v' }

function fixture(raw: unknown) {
  const redis = { getdel: jest.fn().mockResolvedValue(raw === null ? null : JSON.stringify(raw)) }
  const logger = { warn: jest.fn() }
  return {
    redis,
    logger,
    deps: {
      redis: partial<OAuthStateDeps['redis']>(redis),
      logger: partial<OAuthStateDeps['logger']>(logger)
    }
  }
}

async function refused(promise: Promise<unknown>): Promise<void> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e
  )
  expect(err).toBeInstanceOf(AuthException)
  expect(((err as AuthException).getResponse() as { error: { code: string } }).error.code).toBe(
    AUTH_ERROR_CODES.OAUTH_FAILED
  )
}

describe('consumeState with the central callback off', () => {
  it('still binds the state to the cookie before it reads the store', async () => {
    const { deps, redis } = fixture(RECORD)
    await refused(consumeState(deps, 'google', STATE, undefined))
    expect(redis.getdel).not.toHaveBeenCalled()
  })

  it('answers a record that names no origin', async () => {
    const { deps, redis } = fixture(RECORD)
    await expect(consumeState(deps, 'google', STATE, STATE)).resolves.toEqual(RECORD)
    expect(redis.getdel).toHaveBeenCalledWith(`os:${sha256(STATE)}`)
  })

  it('refuses a record that names an origin: it was started for the central mode', async () => {
    const { deps, logger } = fixture({ ...RECORD, originHost: 'https://app.example.com' })
    await refused(consumeState(deps, 'google', STATE, STATE))
    expect(JSON.stringify(logger.warn.mock.calls)).toContain('origin_unexpected')
  })
})

describe('consumeState with the central callback on', () => {
  const ORIGIN = 'https://app.example.com'

  it('does not read the cookie: the callback arrives on another host, which never had it', async () => {
    const { deps, redis } = fixture({ ...RECORD, originHost: ORIGIN })
    await expect(consumeCentralState(deps, 'google', STATE)).resolves.toEqual({
      ...RECORD,
      originHost: ORIGIN
    })
    expect(redis.getdel).toHaveBeenCalledWith(`os:${sha256(STATE)}`)
  })

  it('refuses a record without an origin, as one written before the mode was turned on', async () => {
    const { deps, logger } = fixture(RECORD)
    await refused(consumeCentralState(deps, 'google', STATE))
    expect(JSON.stringify(logger.warn.mock.calls)).toContain('origin_missing')
  })

  it('still refuses another provider, and a missing record', async () => {
    const other = fixture({ ...RECORD, provider: 'apple', originHost: ORIGIN })
    await refused(consumeCentralState(other.deps, 'google', STATE))
    const none = fixture(null)
    await refused(consumeCentralState(none.deps, 'google', STATE))
  })
})
