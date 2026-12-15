/**
 * @fileoverview What `answerResetRequest` answers when the store cannot.
 *
 * The cooldown is the first thing every request consults, before any step that depends on the
 * account, so an unreachable store answers the same 503 for every address and tells the caller
 * nothing about one. A failure after the account is known keeps the 200 the contract promises: it
 * happens only for a registered address, and a 5xx would answer the enumeration question.
 */

import { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { answerResetRequest, type ResetRequest } from './answer-reset-request'

let UNAVAILABLE: AuthException

// Built before the tests and not at load, so an exception that throws on construction fails the tests below rather than the file.
beforeAll(() => {
  UNAVAILABLE = new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
})
const FLOOR_MS = 120

describe('answerResetRequest under a store outage', () => {
  const redis = { setnx: jest.fn(), del: jest.fn(), ttl: jest.fn() }
  const logger = new Logger('answer-reset-request-test')
  const deps = { redis, logger }
  const findAccount = jest.fn()
  const issue = jest.fn()

  /** One request that began just now. */
  function request(): ResetRequest {
    return {
      cooldownKey: 'cooldown:k',
      cooldownSeconds: 60,
      expiresInSeconds: 600,
      floorMs: FLOOR_MS,
      start: Date.now(),
      findAccount,
      isBlocked: () => false,
      issue
    }
  }

  beforeEach(() => {
    jest.resetAllMocks()
    jest.spyOn(logger, 'error').mockImplementation(() => undefined)
    redis.del.mockResolvedValue(true)
    findAccount.mockResolvedValue({ id: 'user-1', status: 'ACTIVE' })
    issue.mockResolvedValue(undefined)
  })

  // Scenario: the cooldown store cannot answer, for an address that exists and one that does not.
  // Expected: the same typed 503 for both, after the floor, and the account is never looked up.
  it.each([
    ['an address that exists', { id: 'user-1', status: 'ACTIVE' }],
    ['an address that does not', null]
  ])('answers 503 after the floor for %s', async (_label, account) => {
    redis.setnx.mockRejectedValue(UNAVAILABLE)
    findAccount.mockResolvedValue(account)
    const started = Date.now()

    const rejection = (await answerResetRequest(deps, request()).catch(
      (error: unknown) => error
    )) as AuthException

    expect(rejection).toBe(UNAVAILABLE)
    expect(Date.now() - started).toBeGreaterThanOrEqual(FLOOR_MS - 5)
    expect(findAccount).not.toHaveBeenCalled()
  })

  // Scenario: the cooldown store fails with something that is not an outage. Expected: the
  // 500 the contract documents for every other failure before the account is known.
  it('answers 500 for a cooldown failure that is not an outage', async () => {
    redis.setnx.mockRejectedValue(new Error('WRONGTYPE'))

    const rejection = (await answerResetRequest(deps, request()).catch(
      (error: unknown) => error
    )) as AuthException

    expect(rejection).toBeInstanceOf(AuthException)
    expect(rejection.getStatus()).toBe(500)
  })

  // Scenario: the cooldown is taken and the account lookup cannot answer because its store is
  // down. Expected: the same typed 503 as the cooldown store, after the floor, with the cooldown
  // released first. Why: the failure comes before the account is known, so it is the same for every
  // address and tells the caller nothing about one.
  it('answers 503 after the floor and releases the cooldown when the lookup store is down', async () => {
    redis.setnx.mockResolvedValue(true)
    findAccount.mockRejectedValue(UNAVAILABLE)
    const started = Date.now()

    const rejection = (await answerResetRequest(deps, request()).catch(
      (error: unknown) => error
    )) as AuthException

    expect(rejection).toBe(UNAVAILABLE)
    expect(Date.now() - started).toBeGreaterThanOrEqual(FLOOR_MS - 5)
    expect(redis.del).toHaveBeenCalledWith('cooldown:k')
    expect(issue).not.toHaveBeenCalled()
  })

  // Scenario: the account lookup fails with something that is not an outage. Expected: the 500 the
  // contract documents for every other failure before the account is known.
  it('answers 500 for a lookup failure that is not an outage', async () => {
    redis.setnx.mockResolvedValue(true)
    findAccount.mockRejectedValue(new Error('constraint violation'))

    const rejection = (await answerResetRequest(deps, request()).catch(
      (error: unknown) => error
    )) as AuthException

    expect(rejection).toBeInstanceOf(AuthException)
    expect(rejection.getStatus()).toBe(500)
  })

  // Scenario: the cooldown is taken, then the store fails while issuing the code. Expected: the
  // 200 stands, the cooldown is kept, and the answer is the one an address that does not exist
  // gets. Why: a release that only a registered address triggers would make its next request
  // report a fresh cooldown.
  it.each([
    ['an address that exists', { id: 'user-1', status: 'ACTIVE' }],
    ['an address that does not', null]
  ])('keeps the cooldown and answers alike for %s after a store failure', async (_label, found) => {
    redis.setnx.mockResolvedValue(true)
    findAccount.mockResolvedValue(found)
    issue.mockRejectedValue(UNAVAILABLE)

    await expect(answerResetRequest(deps, request())).resolves.toStrictEqual({
      expiresInSeconds: 600,
      resendAvailableInSeconds: 60
    })

    expect(redis.del).not.toHaveBeenCalled()
  })

  // Scenario: a cooldown is already running. Expected: the time left on it, never below zero nor
  // above the cooldown, and no account lookup.
  it.each([
    [41, 41],
    [0, 0],
    [-1, 0],
    [-2, 0],
    [3600, 60]
  ])('answers a running cooldown whose TTL reads %i with %i', async (ttl, expected) => {
    redis.setnx.mockResolvedValue(false)
    redis.ttl.mockResolvedValue(ttl)

    await expect(answerResetRequest(deps, request())).resolves.toStrictEqual({
      expiresInSeconds: 600,
      resendAvailableInSeconds: expected
    })

    expect(redis.ttl).toHaveBeenCalledWith('cooldown:k')
    expect(findAccount).not.toHaveBeenCalled()
  })

  // Scenario: the cooldown is running and its time cannot be read. Expected: the typed 503 and no
  // partial answer, before any account lookup.
  it('answers 503 when the running cooldown cannot be read', async () => {
    redis.setnx.mockResolvedValue(false)
    redis.ttl.mockRejectedValue(UNAVAILABLE)

    await expect(answerResetRequest(deps, request())).rejects.toBe(UNAVAILABLE)

    expect(findAccount).not.toHaveBeenCalled()
  })
})
