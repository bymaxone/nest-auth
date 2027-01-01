/// <reference path="../../../test/e2e/ioredis-mock.d.ts" />
/**
 * @fileoverview The pending address change as the account sees it: one change at a time, a read of it,
 * and what happens to it when a second request, a confirmation or a password change lands in between.
 * The store is the in-memory Redis, so the scripts that keep the record and its account index together
 * run for real; only the order in which callers arrive is arranged by the cases.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import RedisMock from 'ioredis-mock'

import { emailChangeIndexKey } from '../constants/email-change-keys'
import { sha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { EmailChangeService } from './email-change.service'
import { settleDefaults, settleMocks } from '../__tests__/settle-mocks'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const HMAC_KEY = 'test-hmac-key'
const FIRST = 'first@example.com'
const SECOND = 'second@example.com'

const mockUserRepo = {
  findById: jest.fn(),
  findByEmail: jest.fn(),
  updateEmail: jest.fn(),
  getLocale: jest.fn()
}
const mockEmailProvider = {
  sendEmailChangeVerification: jest.fn(),
  sendEmailChangedNotification: jest.fn()
}
const mockPasswordService = { compare: jest.fn() }
const mockBruteForce = {
  isLockedOut: jest.fn(),
  ...settleMocks()
}

/** The account as the host's repository holds it; a case changes `passwordHash` to change the password. */
let account: Record<string, unknown>

/** The mail provider's calls, so a case can read the token that was sent to an address. */
function tokenSentTo(address: string): string {
  const call = mockEmailProvider.sendEmailChangeVerification.mock.calls
    .map((c) => c as string[])
    .reverse()
    .find((c) => c[1] === address)
  if (call?.[2] === undefined) throw new Error(`no token was sent to ${address}`)
  return call[2]
}

/** Expects the confirmation to be refused as an unknown, spent or replaced token. */
async function expectInvalid(attempt: Promise<void>): Promise<void> {
  const err = await attempt.then(
    () => null,
    (e: unknown) => e as AuthException
  )
  expect(err).toBeInstanceOf(AuthException)
  expect((err?.getResponse() as { error: { code: string } }).error.code).toBe(
    AUTH_ERROR_CODES.EMAIL_CHANGE_TOKEN_INVALID
  )
}

describe('a pending address change', () => {
  let redis: InstanceType<typeof RedisMock>
  let store: Pick<AuthRedisService, 'get' | 'set' | 'del' | 'eval'>
  let service: EmailChangeService
  let port = 7700

  beforeEach(() => {
    jest.resetAllMocks()
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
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
    mockUserRepo.updateEmail.mockResolvedValue(undefined)
    mockPasswordService.compare.mockResolvedValue(true)
    mockBruteForce.isLockedOut.mockResolvedValue(false)
    settleDefaults(mockBruteForce)
    mockEmailProvider.sendEmailChangeVerification.mockResolvedValue(undefined)
    mockEmailProvider.sendEmailChangedNotification.mockResolvedValue(undefined)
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

  /** Builds the service over `store`; a case that wraps the store calls it again. */
  function build(): void {
    service = new EmailChangeService(
      {
        hmacKey: HMAC_KEY,
        tenants: { mode: 'off' },
        emailChange: { tokenTtlSeconds: 3600 },
        blockedStatuses: ['BANNED', 'INACTIVE', 'SUSPENDED']
      } as never,
      mockUserRepo as never,
      mockEmailProvider as never,
      mockPasswordService as never,
      store as AuthRedisService,
      mockBruteForce as never,
      { assertReauthenticated: jest.fn() } as never,
      hooksRefOf(null)
    )
  }

  const request = (newEmail: string): Promise<void> =>
    service.requestChange('user-1', 'tenant-1', { newEmail, currentPassword: 'right' })
  const confirm = (address: string): Promise<void> =>
    service.confirmChange({ token: tokenSentTo(address) })
  const pending = (): ReturnType<EmailChangeService['getPending']> =>
    service.getPending('user-1', 'tenant-1')
  const keys = (): Promise<string[]> => redis.keys('*')
  const indexKeys = async (): Promise<string[]> =>
    (await keys()).filter((k) => k.startsWith('ecu:'))
  const recordKeys = async (): Promise<string[]> =>
    (await keys()).filter((k) => k.startsWith('ec:'))

  // Scenario: nothing was requested. Expected: the read answers null, not an error. Why: a screen
  // reads it on mount, and "no change" is the common answer.
  it('reads as null when none was requested', async () => {
    await expect(pending()).resolves.toBeNull()
  })

  // Scenario: a change is requested. Expected: the read carries the address, the two instants and
  // when another mail may be asked for, and nothing that could redeem the change. Why: the answer
  // is for the account's own screen; the token is the credential and it travels by mail only.
  it('shows the address and the times, never the token or its digest', async () => {
    await request(FIRST)

    const read = await pending()

    expect(read).toEqual({
      newEmail: FIRST,
      requestedAt: expect.any(String),
      expiresAt: expect.any(String),
      resendAvailableAt: expect.any(String)
    })
    expect(Date.parse(read?.expiresAt ?? '') - Date.parse(read?.requestedAt ?? '')).toBe(3_600_000)
    expect(Date.parse(read?.resendAvailableAt ?? '') - Date.parse(read?.requestedAt ?? '')).toBe(
      60_000
    )
    const text = JSON.stringify(read)
    expect(text).not.toContain(tokenSentTo(FIRST))
    expect(text).not.toContain(sha256(tokenSentTo(FIRST)))
  })

  // Scenario: a second address is requested over a pending one. Expected: the first token stops
  // working, the second confirms, and one record and one index remain. Why: one pending change per
  // account, so a token mailed to an address the owner gave up cannot move the account later.
  it('replaces the pending change, and the earlier token stops working', async () => {
    await request(FIRST)
    await request(SECOND)

    await expectInvalid(confirm(FIRST))
    expect(mockUserRepo.updateEmail).not.toHaveBeenCalled()
    await expect(pending()).resolves.toMatchObject({ newEmail: SECOND })
    expect(await recordKeys()).toEqual([`ec:${sha256(tokenSentTo(SECOND))}`])
    expect(await indexKeys()).toHaveLength(1)

    await confirm(SECOND)
    expect(mockUserRepo.updateEmail).toHaveBeenCalledWith(
      expect.objectContaining({ email: SECOND })
    )
  })

  // Scenario: two requests for one account arrive in the same instant, each having read an empty
  // index. Expected: exactly one token is valid afterwards and one index names it. Why: the store
  // is a compare-and-set on what each read, so the loser re-reads and replaces rather than adding.
  it('leaves one valid token when two requests land at the same time', async () => {
    await Promise.all([request(FIRST), request(SECOND)])

    expect(await recordKeys()).toHaveLength(1)
    expect(await indexKeys()).toHaveLength(1)
    const outcomes = await Promise.allSettled([confirm(FIRST), confirm(SECOND)])
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1)
  })

  // Scenario: a confirmation has read the old token's record when a replacement lands, and only
  // then takes it. Expected: the confirmation is refused, and the replacement's token and index are
  // untouched. Why: the confirmation's delete is a compare-and-delete on what it read; a delete by
  // key would take the new token's index with it.
  it('refuses a confirmation whose token was replaced after it read it, and keeps the replacement', async () => {
    await request(FIRST)
    const stale = tokenSentTo(FIRST)
    const read = store.get
    let replaced = false
    store.get = async (key) => {
      const value = await read(key)
      if (key === `ec:${sha256(stale)}` && !replaced) {
        replaced = true
        await request(SECOND)
      }
      return value
    }

    await expectInvalid(service.confirmChange({ token: stale }))

    expect(mockUserRepo.updateEmail).not.toHaveBeenCalled()
    expect(await recordKeys()).toEqual([`ec:${sha256(tokenSentTo(SECOND))}`])
    expect(await indexKeys()).toHaveLength(1)
    await expect(pending()).resolves.toMatchObject({ newEmail: SECOND })
  })

  // Scenario: the store refuses the replacement outright (memory at its limit refuses a script at its
  // first write). Expected: the request fails, and the earlier change and its token are as they were.
  // Why: a replacement that deleted the old record before failing to write the new one would leave
  // the account with no change at all.
  it('leaves the earlier change whole when the replacement is refused', async () => {
    await request(FIRST)
    const run = store.eval
    store.eval = () =>
      Promise.reject(new Error('OOM command not allowed when used memory > maxmemory'))

    await expect(request(SECOND)).rejects.toThrow('OOM')

    store.eval = run
    await expect(pending()).resolves.toMatchObject({ newEmail: FIRST })
    await confirm(FIRST)
    expect(mockUserRepo.updateEmail).toHaveBeenCalledWith(expect.objectContaining({ email: FIRST }))
  })

  // Scenario: the last mail left a minute ago. Expected: the read says another may be asked for now
  // (`resendAvailableAt` null). Why: a screen shows its resend button from this field alone.
  it('reads resendAvailableAt as null once the resend interval has passed', async () => {
    await request(FIRST)
    const now = Date.now()
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 60_001)

    await expect(pending()).resolves.toMatchObject({ newEmail: FIRST, resendAvailableAt: null })

    clock.mockRestore()
  })

  // Scenario: every attempt to store loses the compare-and-swap to a rival. Expected: three attempts,
  // then TOO_MANY_REQUESTS, and no mail. Why: a request must not spin, and must not mail a token
  // that was never stored.
  it('gives up after three lost races and sends nothing', async () => {
    const run = jest.fn().mockResolvedValue(0)
    store.eval = run

    const err = await request(FIRST).then(
      () => null,
      (e: unknown) => e as AuthException
    )

    expect((err?.getResponse() as { error: { code: string } }).error.code).toBe(
      AUTH_ERROR_CODES.TOO_MANY_REQUESTS
    )
    expect(run).toHaveBeenCalledTimes(3)
    expect(mockEmailProvider.sendEmailChangeVerification).not.toHaveBeenCalled()
  })

  // Scenario: the index names a token whose record has gone. Expected: the read answers null and
  // removes the index. Why: an index the record outlived would otherwise be reported as a change
  // nobody can confirm, for as long as it lived.
  it('drops an index whose record is gone, and reads as null', async () => {
    await request(FIRST)
    await redis.del(...(await recordKeys()))

    await expect(pending()).resolves.toBeNull()

    expect(await keys()).toEqual([])
  })

  // Scenario: the password changed after the request. Expected: the read answers null and removes
  // both keys. Why: the record is bound to the password in force when it was minted, so it can no
  // longer be confirmed and must not be shown as though it could.
  it('reads as null, and clears the pair, once the password has changed', async () => {
    await request(FIRST)
    account = { ...account, passwordHash: 'scrypt:salt:other' }

    await expect(pending()).resolves.toBeNull()

    expect(await keys()).toEqual([])
  })

  // Scenario: the account is gone when the read runs. Expected: null, and the pair is removed.
  it('reads as null, and clears the pair, when the account no longer exists', async () => {
    await request(FIRST)
    mockUserRepo.findById.mockResolvedValue(null)

    await expect(pending()).resolves.toBeNull()

    expect(await keys()).toEqual([])
  })

  // Scenario: a value in the index slot that names no token. Expected: the read answers null and
  // leaves it, and the next request writes over it. Why: the read may not delete what it cannot
  // read, and the account must not be locked out of asking again by it.
  it('reads an unreadable index as nothing, and a request writes over it', async () => {
    const indexKey = emailChangeIndexKey('user-1', 'tenant-1', HMAC_KEY)
    await redis.set(indexKey, 'garbage', 'EX', 3600)

    await expect(pending()).resolves.toBeNull()
    expect(await redis.get(indexKey)).toBe('garbage')

    await request(FIRST)
    await expect(pending()).resolves.toMatchObject({ newEmail: FIRST })
  })

  // Scenario: the index holds a value nobody can read, and a request replaces it. Expected: the
  // script's third key is the new record's own key, so nothing else is deleted. Why: there is no
  // superseded token to name, and an empty digest must not turn into the key `ec:`.
  it('names no other record when it writes over an unreadable index', async () => {
    await redis.set(emailChangeIndexKey('user-1', 'tenant-1', HMAC_KEY), 'garbage', 'EX', 3600)
    const run = jest.spyOn(store, 'eval')

    await request(FIRST)

    const scriptKeys = run.mock.calls[0]?.[1] ?? []
    expect(scriptKeys).toHaveLength(3)
    expect(scriptKeys[2]).toBe(scriptKeys[1])
  })

  // Scenario: a request replaces a pending one. Expected: one log event, the replacement, naming the
  // account; a first request logs the plain request. Why: an operator tells a replaced change from a
  // first one by the event alone.
  it('logs a replacement as one, and a first request as a request', async () => {
    const log = jest.spyOn(Logger.prototype, 'log')

    await request(FIRST)
    await request(SECOND)

    const events = log.mock.calls.map((c) => c[0] as { event?: string; userId?: string })
    expect(events.filter((e) => e.event?.startsWith('AUTH_EMAIL_CHANGE_'))).toEqual([
      expect.objectContaining({ event: 'AUTH_EMAIL_CHANGE_REQUESTED', userId: 'user-1' }),
      expect.objectContaining({ event: 'AUTH_EMAIL_CHANGE_REPLACED', userId: 'user-1' })
    ])
  })

  // Scenario: the read lands exactly when another mail may be asked for. Expected: resendAvailableAt
  // is null. Why: the interval is the time held back; at its end the button is already live.
  it('reads resendAvailableAt as null at the very instant the interval ends', async () => {
    const now = Date.now()
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now)
    await request(FIRST)
    clock.mockReturnValue(now + 60_000)

    await expect(pending()).resolves.toMatchObject({ resendAvailableAt: null })

    clock.mockRestore()
  })

  // Scenario: a token minted before accounts had an index. Expected: it still confirms, and the read
  // does not show it. Why: legacy tokens live until they expire; a deploy must not strand a link
  // already in someone's mailbox.
  it('still confirms a token that has no index, and the read does not show it', async () => {
    const token = 'c'.repeat(64)
    await redis.set(
      `ec:${sha256(token)}`,
      JSON.stringify({
        userId: 'user-1',
        newEmail: FIRST,
        tenantId: 'tenant-1',
        passwordFingerprint: sha256(String(account['passwordHash']))
      }),
      'EX',
      3600
    )

    await expect(pending()).resolves.toBeNull()
    await service.confirmChange({ token })

    expect(mockUserRepo.updateEmail).toHaveBeenCalledWith(expect.objectContaining({ email: FIRST }))
    expect(await keys()).toEqual([])
  })

  // Scenario: the change is confirmed. Expected: the read is null and neither key remains.
  it('removes the record and the index when it is confirmed', async () => {
    await request(FIRST)

    await confirm(FIRST)

    await expect(pending()).resolves.toBeNull()
    expect(await keys()).toEqual([])
  })

  // Scenario: the account stores an empty string for "no password". Expected: the request, the read
  // and the confirmation agree it has none, so the token confirms. Why: the request writes the
  // empty fingerprint for such an account, and the later readers must compare it as the same absence.
  describe('an account that stores an empty string for no password', () => {
    beforeEach(() => {
      account = { ...account, passwordHash: '' }
    })

    it('confirms the token it minted', async () => {
      await request(FIRST)

      await confirm(FIRST)

      expect(mockUserRepo.updateEmail).toHaveBeenCalledWith(
        expect.objectContaining({ email: FIRST })
      )
    })

    it('reads the pending change and keeps the pair', async () => {
      await request(FIRST)

      await expect(pending()).resolves.toMatchObject({ newEmail: FIRST })

      expect(await keys()).not.toEqual([])
    })

    it('refuses the token once a password is set in between', async () => {
      await request(FIRST)
      account = { ...account, passwordHash: 'scrypt:salt:hash' }

      await expectInvalid(confirm(FIRST))
    })
  })
})
