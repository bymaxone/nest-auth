/**
 * The cooldown of the flows that mail a code: its key, the seconds a caller is told to wait, and
 * the claim a sign-up makes once its first code is sent.
 */

import { claimFirstCodeCooldown, readResendAvailable, resendCooldownKey } from './resend-cooldown'

const redis = { setnx: jest.fn(), ttl: jest.fn() }
const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() }

const claim = (sent: boolean) =>
  claimFirstCodeCooldown(redis, logger, {
    cooldownKey: 'cooldown:k',
    expiresInSeconds: 900,
    sent
  })

beforeEach(() => {
  jest.resetAllMocks()
})

describe('resendCooldownKey', () => {
  // Scenario: each flow. Expected: the key both backends share a store under.
  it.each(['email_verification', 'password_reset'] as const)('names the %s key', (flow) => {
    expect(resendCooldownKey(flow, 'abc')).toBe(`resend:${flow}:abc`)
  })
})

describe('readResendAvailable', () => {
  // Scenario: every kind of TTL answer, including a key that is absent (-2) or has no expiry (-1).
  // Expected: never below zero, never above the cooldown.
  it.each([
    [-2, 0],
    [-1, 0],
    [0, 0],
    [1, 1],
    [59, 59],
    [60, 60],
    [61, 60]
  ])('reads a TTL of %i as %i', async (ttl, expected) => {
    redis.ttl.mockResolvedValue(ttl)

    await expect(readResendAvailable(redis, 'cooldown:k')).resolves.toBe(expected)

    expect(redis.ttl).toHaveBeenCalledWith('cooldown:k')
  })

  // Scenario: the store cannot answer. Expected: its own failure, not a number.
  it('passes on the failure of the store', async () => {
    const failure = new Error('store down')
    redis.ttl.mockRejectedValue(failure)

    await expect(readResendAvailable(redis, 'cooldown:k')).rejects.toBe(failure)
  })
})

describe('claimFirstCodeCooldown', () => {
  // Scenario: the first code was sent and no cooldown runs. Expected: claimed for 60 seconds and
  // reported in full.
  it('claims the cooldown of a code that was sent', async () => {
    redis.setnx.mockResolvedValue(true)

    await expect(claim(true)).resolves.toStrictEqual({
      expiresInSeconds: 900,
      resendAvailableInSeconds: 60
    })

    expect(redis.setnx).toHaveBeenCalledWith('cooldown:k', 60)
    expect(redis.ttl).not.toHaveBeenCalled()
  })

  // Scenario: a cooldown already runs for the address. Expected: what is left of it.
  it('reports the cooldown already running', async () => {
    redis.setnx.mockResolvedValue(false)
    redis.ttl.mockResolvedValue(17)

    await expect(claim(true)).resolves.toStrictEqual({
      expiresInSeconds: 900,
      resendAvailableInSeconds: 17
    })
  })

  // Scenario: no code was sent. Expected: nothing is claimed, so the next one can be asked for.
  it('claims nothing for a code that was not sent', async () => {
    redis.ttl.mockResolvedValue(-2)

    await expect(claim(false)).resolves.toStrictEqual({
      expiresInSeconds: 900,
      resendAvailableInSeconds: 0
    })

    expect(redis.setnx).not.toHaveBeenCalled()
  })

  // Scenario: the store fails after the account was created. Expected: the sign-up is not failed
  // for it; the failure is logged once and no cooldown is reported.
  it.each([
    ['the claim', true],
    ['the read', false]
  ])('logs and reports no cooldown when %s fails', async (_what, sent) => {
    redis.setnx.mockRejectedValue(new Error('store down'))
    redis.ttl.mockRejectedValue(new Error('store down'))

    await expect(claim(sent)).resolves.toStrictEqual({
      expiresInSeconds: 900,
      resendAvailableInSeconds: 0
    })

    expect(logger.warn).toHaveBeenCalledTimes(1)
    expect(logger.warn.mock.calls[0]?.[0]).toMatchObject({
      event: 'AUTH_STORE_DEGRADED',
      operation: 'register_resend_cooldown'
    })
  })
})
