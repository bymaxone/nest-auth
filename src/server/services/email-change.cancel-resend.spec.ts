/// <reference path="../../../test/e2e/ioredis-mock.d.ts" />
/**
 * @fileoverview Withdrawing a pending address change and mailing it again. The store is the in-memory
 * Redis, so the script that swaps a token runs for real; the cases arrange only the order in which
 * callers arrive, and move the clock by rewriting the instants the index holds.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import RedisMock from 'ioredis-mock'

import { emailChangeIndexKey } from '../constants/email-change-keys'
import { sha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { EmailChangeLifecycleEvent } from '../interfaces/auth-hooks.interface'
import { readIndexValue } from '../redis/email-change.script'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { EmailChangeService } from './email-change.service'
import { settleDefaults, settleMocks } from '../__tests__/settle-mocks'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const HMAC_KEY = 'test-hmac-key'
const FIRST = 'first@example.com'
const INDEX_KEY = emailChangeIndexKey('user-1', 'tenant-1', HMAC_KEY)

const mockUserRepo = {
  findById: jest.fn(),
  findByEmail: jest.fn(),
  updateEmail: jest.fn(),
  getLocale: jest.fn()
}
const mockEmailProvider = {
  sendEmailChangeVerification: jest.fn(),
  sendEmailChangedNotification: jest.fn(),
  sendEmailChangeCancelledNotification: jest.fn()
}
const mockPasswordService = { compare: jest.fn() }
const mockBruteForce = {
  isLockedOut: jest.fn(),
  ...settleMocks()
}
const onEmailChangeLifecycle = jest.fn()

/** Reads the code an exception carries. */
function codeOf(err: unknown): string {
  expect(err).toBeInstanceOf(AuthException)
  return ((err as AuthException).getResponse() as { error: { code: string } }).error.code
}

describe('cancelling and resending a pending address change', () => {
  let redis: InstanceType<typeof RedisMock>
  let store: Pick<AuthRedisService, 'get' | 'set' | 'del' | 'eval'>
  let service: EmailChangeService
  let account: Record<string, unknown>
  let port = 7900

  beforeEach(() => {
    jest.resetAllMocks()
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    redis = new RedisMock({ port: port++ })
    account = {
      id: 'user-1',
      email: 'old@example.com',
      passwordHash: 'scrypt:salt:hash',
      status: 'active',
      tenantId: 'tenant-1'
    }
    mockUserRepo.findById.mockImplementation(() => Promise.resolve(account))
    mockUserRepo.findByEmail.mockResolvedValue(null)
    mockPasswordService.compare.mockResolvedValue(true)
    mockBruteForce.isLockedOut.mockResolvedValue(false)
    settleDefaults(mockBruteForce)
    mockEmailProvider.sendEmailChangeVerification.mockResolvedValue(undefined)
    mockEmailProvider.sendEmailChangeCancelledNotification.mockResolvedValue(undefined)
    onEmailChangeLifecycle.mockResolvedValue(undefined)
    store = {
      get: (key) => redis.get(key),
      set: async (key, value, ttl) => {
        await redis.set(key, value, 'EX', ttl ?? 60)
      },
      del: async (key) => (await redis.del(key)) > 0,
      eval: (script, keys, args) => redis.eval(script, keys.length, ...keys, ...args)
    }
    build()
  })

  afterEach(() => redis.disconnect())

  function build(provider: object = mockEmailProvider): void {
    service = new EmailChangeService(
      {
        hmacKey: HMAC_KEY,
        tenants: { mode: 'off' },
        emailChange: { tokenTtlSeconds: 3600 },
        blockedStatuses: ['BANNED', 'INACTIVE', 'SUSPENDED']
      } as never,
      mockUserRepo as never,
      provider as never,
      mockPasswordService as never,
      store as AuthRedisService,
      mockBruteForce as never,
      { assertReauthenticated: jest.fn() } as never,
      hooksRefOf({ onEmailChangeLifecycle })
    )
  }

  const request = (newEmail = FIRST): Promise<void> =>
    service.requestChange('user-1', 'tenant-1', { newEmail, currentPassword: 'right' })
  const resend = (): ReturnType<EmailChangeService['resend']> =>
    service.resend('user-1', 'tenant-1')
  const cancel = (): Promise<void> => service.cancel('user-1', 'tenant-1')
  const mailed = (): string[] =>
    mockEmailProvider.sendEmailChangeVerification.mock.calls.map((c) => (c as string[])[2] ?? '')
  const events = (): EmailChangeLifecycleEvent[] =>
    onEmailChangeLifecycle.mock.calls.map((c) => c[0] as EmailChangeLifecycleEvent)
  const settled = (): Promise<void> => new Promise((done) => setImmediate(done))
  const failure = (p: Promise<unknown>): Promise<unknown> =>
    p.then(
      () => null,
      (e: unknown) => e
    )

  /** Moves the pending change `ms` into the past: its last mail, and optionally its count. */
  async function age(ms: number, sentCount?: number): Promise<void> {
    const raw = (await redis.get(INDEX_KEY)) as string
    const index = readIndexValue(raw)
    if (index === null) throw new Error('no index')
    const cut = raw.indexOf('\n')
    const fields = {
      ...index,
      lastSentAt: new Date(Date.parse(index.lastSentAt) - ms).toISOString(),
      sentCount: sentCount ?? index.sentCount
    }
    delete (fields as { tokenHash?: string }).tokenHash
    await redis.set(INDEX_KEY, `${raw.slice(0, cut)}\n${JSON.stringify(fields)}`, 'EX', 3000)
  }

  describe('cancel', () => {
    // Scenario: nothing is pending. Expected: it answers, mails nothing and announces nothing. Why:
    // the route is no oracle for whether a change exists.
    it('answers the same when nothing is pending', async () => {
      await expect(cancel()).resolves.toBeUndefined()

      expect(mockEmailProvider.sendEmailChangeCancelledNotification).not.toHaveBeenCalled()
      expect(events()).toEqual([])
    })

    // Scenario: a change is pending and the account cancels it. Expected: the record and the index
    // are gone, the current address is told, and the host hears `cancelled` with reason `user`.
    it('removes the change, tells the current address and announces it', async () => {
      await request()

      await cancel()
      await settled()

      expect(await redis.keys('*')).toEqual([])
      expect(mockEmailProvider.sendEmailChangeCancelledNotification).toHaveBeenCalledWith(
        'tenant-1',
        'old@example.com',
        FIRST
      )
      expect(events().at(-1)).toMatchObject({ type: 'cancelled', reason: 'user', newEmail: FIRST })
      await expect(service.confirmChange({ token: mailed()[0] ?? '' })).rejects.toBeInstanceOf(
        AuthException
      )
    })

    // Scenario: the provider has no cancellation notice. Expected: the change is still withdrawn.
    it('withdraws the change when the provider sends no cancellation notice', async () => {
      build({ sendEmailChangeVerification: mockEmailProvider.sendEmailChangeVerification })
      await request()
      mockUserRepo.getLocale.mockClear()

      await cancel()

      expect(await redis.keys('*')).toEqual([])
      // Nothing to send, so nothing is looked up to send it with.
      expect(mockUserRepo.getLocale).not.toHaveBeenCalled()
    })

    // Scenario: the notice cannot be delivered. Expected: the change is still withdrawn.
    it('withdraws the change when the notice fails', async () => {
      await request()
      mockEmailProvider.sendEmailChangeCancelledNotification.mockRejectedValue(new Error('down'))

      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)

      await expect(cancel()).resolves.toBeUndefined()

      expect(await redis.keys('*')).toEqual([])
      expect(error).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'AUTH_DELIVERY_FAILED',
          kind: 'email_change_cancelled_notice'
        })
      )
    })

    // Scenario: the pending change is replaced between the read and the delete, on every attempt.
    // Expected: 429, not a silent success. Why: the cancel did not take.
    it('answers 429 when the change is replaced under it on every attempt', async () => {
      await request()
      const evalOriginal = store.eval
      let replacements = 0
      const rival: typeof store.eval = async (script, keys, args) => {
        // The rival goes through the real script, so the delete below meets an index it did not read.
        store.eval = evalOriginal
        replacements += 1
        await request(`other${replacements}@example.com`)
        store.eval = rival
        return evalOriginal(script, keys, args)
      }
      store.eval = rival
      const err = await failure(cancel())

      expect(codeOf(err)).toBe(AUTH_ERROR_CODES.TOO_MANY_REQUESTS)
      // Three attempts, no fourth: each one meets one replacement.
      expect(replacements).toBe(3)
    })
  })

  describe('resend', () => {
    // Scenario: nothing is pending. Expected: 404 not pending.
    it('refuses with 404 when nothing is pending', async () => {
      expect(codeOf(await failure(resend()))).toBe(AUTH_ERROR_CODES.EMAIL_CHANGE_NOT_PENDING)
    })

    // Scenario: resend right after the request. Expected: 429 with the seconds left.
    it('refuses inside the interval, with the seconds to wait', async () => {
      await request()

      const err = (await failure(resend())) as AuthException

      expect(codeOf(err)).toBe(AUTH_ERROR_CODES.TOO_MANY_REQUESTS)
      const { retryAfterSeconds } = (
        err.getResponse() as { error: { details: { retryAfterSeconds: number } } }
      ).error.details
      expect(retryAfterSeconds).toBeGreaterThan(0)
      expect(retryAfterSeconds).toBeLessThanOrEqual(60)
      expect(mailed()).toHaveLength(1)
    })

    // Scenario: the interval has passed. Expected: a new token is mailed, the old one stops
    // working, the new one confirms, the expiry does not move and the count goes up.
    it('mails a new token, kills the old one and keeps the expiry', async () => {
      await request()
      const before = Date.parse(
        (readIndexValue((await redis.get(INDEX_KEY)) as string) ?? { expiresAt: '' }).expiresAt
      )
      await age(61_000)

      const read = await resend()
      await settled()

      expect(Date.parse(read.expiresAt)).toBe(before)
      expect(Date.parse(read.resendAvailableAt ?? '')).toBeGreaterThan(Date.now())
      expect(mailed()).toHaveLength(2)
      expect(await redis.keys('ec:*')).toEqual([`ec:${sha256(mailed()[1] ?? '')}`])
      await expect(service.confirmChange({ token: mailed()[0] ?? '' })).rejects.toBeInstanceOf(
        AuthException
      )
      expect(events().at(-1)).toMatchObject({ type: 'resent', newEmail: FIRST })
      await service.confirmChange({ token: mailed()[1] ?? '' })
      expect(mockUserRepo.updateEmail).toHaveBeenCalledWith(
        expect.objectContaining({ email: FIRST })
      )
    })

    // Scenario: five mails have gone out. Expected: refused until the change expires.
    it('refuses after the last permitted mail, until the change expires', async () => {
      await request()
      await age(61_000, 5)

      const err = (await failure(resend())) as AuthException

      expect(codeOf(err)).toBe(AUTH_ERROR_CODES.TOO_MANY_REQUESTS)
      const { retryAfterSeconds } = (
        err.getResponse() as { error: { details: { retryAfterSeconds: number } } }
      ).error.details
      expect(retryAfterSeconds).toBeGreaterThan(3_000)
    })

    // Scenario: the address was registered meanwhile. Expected: 409, the change dropped, the host
    // told with reason `address_taken`.
    it('answers 409, drops the change and announces it when the address was taken', async () => {
      await request()
      await age(61_000)
      mockUserRepo.findByEmail.mockResolvedValue({ id: 'other', tenantId: 'tenant-1' })

      expect(codeOf(await failure(resend()))).toBe(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
      await settled()

      expect(await redis.keys('*')).toEqual([])
      expect(events().at(-1)).toMatchObject({ type: 'cancelled', reason: 'address_taken' })
    })

    // Scenario: the repository fails to answer while the address is re-checked. Expected: its error
    // surfaces and the change is left alone: a failed lookup is not a taken address, so nothing is
    // dropped and the host is told nothing.
    it('keeps the change and announces nothing when the address lookup fails', async () => {
      await request()
      await age(61_000)
      const down = new Error('db down')
      mockUserRepo.findByEmail.mockRejectedValueOnce(down)

      expect(await failure(resend())).toBe(down)
      await settled()

      expect(await redis.keys('ec:*')).toEqual([`ec:${sha256(mailed()[0] ?? '')}`])
      expect(events().filter((e) => e.type === 'cancelled')).toEqual([])
      expect(mailed()).toHaveLength(1)
    })

    // Scenario: the address was taken, and a rival replaced the change before the drop. Expected:
    // still 409, and the rival's change is neither dropped nor announced as cancelled.
    it('answers 409 and leaves a change that replaced it alone', async () => {
      await request()
      await age(61_000)
      const taken = { id: 'other', tenantId: 'tenant-1' }
      mockUserRepo.findByEmail.mockImplementationOnce(async () => {
        // The rival's own request must see the address free; only the resend sees it taken.
        mockUserRepo.findByEmail.mockResolvedValue(null)
        await request('rival@example.com')
        await age(61_000)
        mockUserRepo.findByEmail.mockResolvedValue(taken)
        return taken
      })

      expect(codeOf(await failure(resend()))).toBe(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
      await settled()

      expect(await redis.keys('ec:*')).toHaveLength(1)
      expect(events().filter((e) => e.type === 'cancelled')).toEqual([])
    })

    // Scenario: the read finds the change past its expiry while the store still holds it, so there
    // is no time to store a token for and the re-read finds it, no longer held back. Expected: 429
    // with the plain interval, not a false 404.
    it('answers 429 with the plain interval when a past-expiry change is still stored', async () => {
      await request()
      await age(61_000)
      const raw = (await redis.get(INDEX_KEY)) as string
      const cut = raw.indexOf('\n')
      const fields = JSON.parse(raw.slice(cut + 1)) as Record<string, unknown>
      fields['expiresAt'] = new Date(Date.now() - 1_000).toISOString()
      await redis.set(INDEX_KEY, `${raw.slice(0, cut)}\n${JSON.stringify(fields)}`, 'EX', 3000)

      const err = (await failure(resend())) as AuthException

      expect(codeOf(err)).toBe(AUTH_ERROR_CODES.TOO_MANY_REQUESTS)
      expect(
        (err.getResponse() as { error: { details: { retryAfterSeconds: number } } }).error.details
          .retryAfterSeconds
      ).toBe(60)
    })

    // Scenario: the mail cannot be sent. Expected: the failure surfaces and the old link still
    // works, since nothing was swapped.
    it('keeps the old link when the mail cannot be sent', async () => {
      await request()
      await age(61_000)
      mockEmailProvider.sendEmailChangeVerification.mockRejectedValueOnce(new Error('down'))

      await failure(resend())

      expect(await redis.keys('ec:*')).toEqual([`ec:${sha256(mailed()[0] ?? '')}`])
    })

    // Scenario: another resend lands between this one's mail and its swap, so it has mailed and
    // the swap loses. Expected: 429 with the interval, since the change is still pending and was
    // just mailed.
    it('answers 429 when a concurrent resend wins the swap', async () => {
      await request()
      await age(61_000)
      const evalOriginal = store.eval
      let raced = false
      store.eval = async (script, keys, args) => {
        if (!raced) {
          raced = true
          store.eval = evalOriginal
          await resend()
        }
        return evalOriginal(script, keys, args)
      }

      const err = (await failure(resend())) as AuthException

      expect(codeOf(err)).toBe(AUTH_ERROR_CODES.TOO_MANY_REQUESTS)
      expect(
        (err.getResponse() as { error: { details: { retryAfterSeconds: number } } }).error.details
          .retryAfterSeconds
      ).toBeGreaterThan(0)
      expect(mailed()).toHaveLength(3)
    })

    // Scenario: the change is cancelled between this resend's mail and its swap. Expected: 404.
    it('answers 404 when the change is gone by the time the swap loses', async () => {
      await request()
      await age(61_000)
      const evalOriginal = store.eval
      store.eval = async (script, keys, args) => {
        store.eval = evalOriginal
        await cancel()
        return evalOriginal(script, keys, args)
      }

      expect(codeOf(await failure(resend()))).toBe(AUTH_ERROR_CODES.EMAIL_CHANGE_NOT_PENDING)
    })

    // Scenario: the change expires between the read and the swap. Expected: 404, nothing written.
    it('answers 404 when the change has no time left to store a token for', async () => {
      await request()
      await age(61_000)
      const raw = (await redis.get(INDEX_KEY)) as string
      const cut = raw.indexOf('\n')
      const fields = JSON.parse(raw.slice(cut + 1)) as Record<string, unknown>
      fields['expiresAt'] = new Date(Date.now() + 5).toISOString()
      // The store's own clock runs out with the change's, as it does outside a test.
      await redis.set(INDEX_KEY, `${raw.slice(0, cut)}\n${JSON.stringify(fields)}`, 'PX', 15)
      await redis.pexpire(`ec:${raw.slice(0, cut)}`, 15)
      mockEmailProvider.sendEmailChangeVerification.mockImplementation(
        () => new Promise((done) => setTimeout(done, 20))
      )

      const err = await failure(resend())

      expect(codeOf(err)).toBe(AUTH_ERROR_CODES.EMAIL_CHANGE_NOT_PENDING)
    })
  })

  describe('what it records and stores', () => {
    const logged = (event: string): unknown[] =>
      (Logger.prototype.log as jest.Mock).mock.calls
        .map((c) => c[0] as Record<string, unknown>)
        .filter((entry) => entry.event === event)

    // Scenario: a change is withdrawn by its owner. Expected: one log entry that names the account.
    it('logs a withdrawal with the account it concerns', async () => {
      await request()

      await cancel()

      expect(logged('AUTH_EMAIL_CHANGE_CANCELLED')).toEqual([
        expect.objectContaining({ userId: 'user-1', subjectUserId: 'user-1' })
      ])
    })

    // Scenario: a change is dropped because its address was taken. Expected: the same entry.
    it('logs a drop for a taken address with the account it concerns', async () => {
      await request()
      await age(61_000)
      mockUserRepo.findByEmail.mockResolvedValue({ id: 'other', tenantId: 'tenant-1' })

      await failure(resend())

      expect(logged('AUTH_EMAIL_CHANGE_CANCELLED')).toEqual([
        expect.objectContaining({ userId: 'user-1', subjectUserId: 'user-1' })
      ])
    })

    // Scenario: a resend goes out. Expected: one entry naming the account, the count goes up by
    // one, and the new token lives for the seconds the change has left, not for a thousand times
    // that.
    it('logs a resend, counts the mail and gives the new token the time the change has left', async () => {
      await request()
      await age(61_000)

      await resend()

      expect(logged('AUTH_EMAIL_CHANGE_RESENT')).toEqual([
        expect.objectContaining({ userId: 'user-1', subjectUserId: 'user-1' })
      ])
      expect(readIndexValue((await redis.get(INDEX_KEY)) as string)?.sentCount).toBe(2)
      const ttl = await redis.ttl(`ec:${sha256(mailed()[1] ?? '')}`)
      expect(ttl).toBeGreaterThan(3_000)
      expect(ttl).toBeLessThanOrEqual(3_600)
    })

    // Scenario: the change ran out less than a second before the swap, so the whole seconds left
    // round to nothing. Expected: no token is stored for no time, and the refusal is the plain
    // interval, as it is for a change that ran out longer ago.
    it('stores no token for a change that ran out within the last second', async () => {
      await request()
      await age(61_000)
      const raw = (await redis.get(INDEX_KEY)) as string
      const cut = raw.indexOf('\n')
      const fields = JSON.parse(raw.slice(cut + 1)) as Record<string, unknown>
      fields['expiresAt'] = new Date(Date.now() - 500).toISOString()
      await redis.set(INDEX_KEY, `${raw.slice(0, cut)}\n${JSON.stringify(fields)}`, 'EX', 3000)

      const err = await failure(resend())

      expect(codeOf(err)).toBe(AUTH_ERROR_CODES.TOO_MANY_REQUESTS)
      expect(await redis.keys('ec:*')).toEqual([`ec:${sha256(mailed()[0] ?? '')}`])
    })
  })
})
