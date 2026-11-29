/**
 * @fileoverview Tests for the retry marker helpers: writing it when a logout attempt fails and
 * settling it when a logout completes.
 */

import type { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { expectEvent } from '../__tests__/log-events'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { rememberPendingLogout, settleLogoutWrites, settlePendingLogout } from './pending-logout'

const KEY = 'lp:abc'
const OWNER = { userId: 'user-1', tenantId: 'tenant-1' }
const KEPT = { operation: 'logout_owner_keep', detail: '<error>' }
const CLEARED = { operation: 'logout_marker_clear', detail: '<error>' }
const REFUSED = new Error('READONLY You can not write against a read only replica')

describe('pending logout marker', () => {
  const redis = { setRevocation: jest.fn(), del: jest.fn(), get: jest.fn() }
  const logger = { warn: jest.fn() }
  const asRedis = redis as unknown as AuthRedisService
  const asLogger = logger as unknown as Logger
  const warned: jest.SpyInstance = logger.warn

  beforeEach(() => {
    jest.resetAllMocks()
    redis.setRevocation.mockResolvedValue(undefined)
    redis.del.mockResolvedValue(true)
  })

  describe('rememberPendingLogout', () => {
    // The record carries the owner and, when the session named one, the tenant; a record with no
    // tenant omits the field entirely rather than writing the string `undefined`.
    it.each([
      [
        'a tenant',
        { userId: 'user-1', tenantId: 'tenant-1' },
        '{"userId":"user-1","tenantId":"tenant-1"}'
      ],
      ['no tenant', { userId: 'admin-1', tenantId: undefined }, '{"userId":"admin-1"}']
    ])(
      'writes the owner with %s under the key and lifetime it was given',
      async (_name, owner, json) => {
        await expect(rememberPendingLogout(asRedis, KEY, owner, 900, asLogger)).resolves.toBe(true)

        expect(redis.setRevocation).toHaveBeenCalledWith(KEY, json, 900)
        expect(logger.warn).not.toHaveBeenCalled()
      }
    )

    // The write is best effort: a refused write is reported without the key or the owner, and never
    // thrown, because the logout is already failing and its own error is the one to raise.
    it('reports a refused write without throwing and without naming the key or the owner', async () => {
      redis.setRevocation.mockRejectedValue(REFUSED)

      await expect(
        rememberPendingLogout(
          asRedis,
          KEY,
          { userId: 'user-1', tenantId: 'tenant-1' },
          300,
          asLogger
        )
      ).resolves.toBe(false)

      expect(logger.warn).toHaveBeenCalledTimes(1)
      expectEvent(warned, 'AUTH_STORE_DEGRADED', KEPT, [KEY, 'user-1'])
    })
  })

  describe('settleLogoutWrites', () => {
    const marker = { redis: asRedis, key: KEY, owner: OWNER, ttlSeconds: 900, logger: asLogger }

    /** Runs the writes, each refused when named, and says what ran and what was raised. */
    async function settle(
      refused: string[],
      keep: typeof marker | null = marker
    ): Promise<{ ran: string[]; raised: string[] }> {
      const ran: string[] = []
      const write = (name: string) => (): Promise<void> => {
        ran.push(name)
        return refused.includes(name) ? Promise.reject(new Error(name)) : Promise.resolve()
      }
      redis.setRevocation.mockImplementation(write('marker'))
      const failures = await settleLogoutWrites(
        {
          access: () => [write('token'), write('end')],
          session: [write('session')],
          rest: [write('rest')]
        },
        keep ?? undefined
      )
      return { ran, raised: failures.map((failure) => (failure as Error).message) }
    }

    // The marker is written first. The session is deleted only once the sign-in has ended.
    it.each([
      ['nothing', [], ['marker', 'token', 'end', 'session', 'rest'], []],
      ['a token write', ['token'], ['marker', 'token', 'end', 'session', 'rest'], ['token']],
      ['the end of the sign-in', ['end'], ['marker', 'token', 'end', 'rest'], ['end']],
      [
        'the deletion of the session',
        ['session'],
        ['marker', 'token', 'end', 'session', 'rest'],
        ['session']
      ],
      ['a later write', ['rest'], ['marker', 'token', 'end', 'session', 'rest'], ['rest']],
      ['the marker', ['marker'], ['marker', 'token', 'end', 'session', 'rest'], []],
      [
        'the marker and a later write',
        ['marker', 'rest'],
        ['marker', 'token', 'end', 'session', 'rest', 'marker'],
        ['rest']
      ]
    ])('with %s refused', async (_name, refused, ran, raised) => {
      // Strict, so that an extra entry which carries no message is not taken for no entry.
      await expect(settle(refused)).resolves.toStrictEqual({ ran, raised })
    })

    // The access writes are asked to keep the sessions with their entry only when the store refused
    // the marker, and never when there is no marker to write.
    it.each([
      ['taken', false, marker, false],
      ['refused', true, marker, true],
      ['not needed', true, null, false]
    ])('asks for the coupled end when the marker is %s', async (_name, refuses, keep, together) => {
      if (refuses) redis.setRevocation.mockRejectedValue(REFUSED)
      else redis.setRevocation.mockResolvedValue(undefined)
      const access = jest.fn(() => [])

      await settleLogoutWrites({ access, session: [], rest: [] }, keep ?? undefined)

      expect(access).toHaveBeenCalledWith(together)
    })

    // Only the last access write ends the sign-in: any number may precede it, each runs once, and a
    // refusal among them does not keep the session from being deleted.
    it('runs each earlier access write once and still deletes the session when one is refused', async () => {
      const ran: string[] = []
      const write = (name: string) => (): Promise<void> => {
        ran.push(name)
        return name === 'second' ? Promise.reject(new Error(name)) : Promise.resolve()
      }
      redis.setRevocation.mockImplementation(write('marker'))

      const failures = await settleLogoutWrites(
        {
          access: () => [write('first'), write('second'), write('end')],
          session: [write('session')],
          rest: []
        },
        marker
      )

      expect(ran).toStrictEqual(['marker', 'first', 'second', 'end', 'session'])
      expect(failures).toStrictEqual([new Error('second')])
    })

    // A refused marker adds no error: the logout is already failing.
    it('raises only the write that failed when the marker is refused too', async () => {
      const result = await settle(['rest', 'marker'])

      expect(result.raised).toEqual(['rest'])
    })

    // Every failure is returned, in the order its write ran.
    it('returns every error in the order of the writes', async () => {
      const result = await settle(['token', 'session', 'rest'])

      expect(result.raised).toEqual(['token', 'session', 'rest'])
    })

    // With no marker to write, the owner came from one already, and there is no session to keep.
    it('deletes the session when there is no marker to write', async () => {
      const result = await settle(['end'], null)

      expect(result).toEqual({ ran: ['token', 'end', 'session', 'rest'], raised: ['end'] })
    })
  })

  describe('settlePendingLogout', () => {
    // The marker is always removed; an owner read from the session announces regardless, and one
    // read from the marker announces only if this call removed it.
    it.each([
      ['the session, marker present', true, true, true],
      ['the session, marker absent', true, false, true],
      ['the marker, removed by this call', false, true, true],
      ['the marker, already removed by another', false, false, false]
    ])('announces for %s: %s', async (_name, fromSession, removed, announced) => {
      redis.del.mockResolvedValue(removed)

      await expect(
        settlePendingLogout(asRedis, KEY, fromSession, OWNER, 900, asLogger)
      ).resolves.toBe(announced)

      expect(redis.del).toHaveBeenCalledWith(KEY)
      expect(logger.warn).not.toHaveBeenCalled()
    })

    // An owner read from the marker whose claim the store refuses answers an error and announces
    // nothing: answering success would keep the client from retrying, and no later call would ever
    // announce this logout. The marker stays, so the retry claims it and announces once.
    it('answers an error when the claim of a marker-sourced owner is refused', async () => {
      redis.del.mockRejectedValue(REFUSED)

      const failure = await settlePendingLogout(asRedis, KEY, false, OWNER, 900, asLogger).catch(
        (err: unknown) => err
      )

      expect(failure).toBeInstanceOf(AuthException)
      expect((failure as AuthException).getResponse()).toMatchObject({
        error: { code: AUTH_ERROR_CODES.INTERNAL }
      })
      expect(logger.warn).toHaveBeenCalledTimes(1)
      expectEvent(warned, 'AUTH_STORE_DEGRADED', CLEARED, [KEY])
      expect(redis.get).not.toHaveBeenCalled()
      expect(redis.setRevocation).not.toHaveBeenCalled()
    })

    describe('a stale marker whose removal the store refuses', () => {
      /** The code of the error a rejected settle carried. */
      async function refusedCode(): Promise<string | undefined> {
        const failure = await settlePendingLogout(asRedis, KEY, true, OWNER, 900, asLogger).catch(
          (err: unknown) => err
        )
        if (!(failure instanceof AuthException)) return undefined
        return (failure.getResponse() as { error?: { code?: string } }).error?.code
      }

      beforeEach(() => {
        redis.del.mockRejectedValue(REFUSED)
      })

      // A second read shows no marker is left, so no later retry can claim one and announce this
      // logout again: it is announced now.
      it('announces when a second read shows no marker is left', async () => {
        redis.get.mockResolvedValue(null)

        await expect(settlePendingLogout(asRedis, KEY, true, OWNER, 900, asLogger)).resolves.toBe(
          true
        )

        expect(redis.get).toHaveBeenCalledWith(KEY)
        expect(redis.setRevocation).not.toHaveBeenCalled()
      })

      // A marker still there would be claimed, and announced, by the retry; announcing now would
      // announce the same logout twice. The session is already gone, so the retry settles it.
      it('answers an error when a second read still finds the marker, and announces nothing', async () => {
        redis.get.mockResolvedValue('{"userId":"user-1","tenantId":"tenant-1"}')

        expect(await refusedCode()).toBe(AUTH_ERROR_CODES.INTERNAL)

        expect(redis.setRevocation).not.toHaveBeenCalled()
      })

      // Whether a marker is left is unknown, so the owner is recorded again, best effort, under
      // the lifetime it was given, and the logout answers an error for the retry to settle.
      it('records the owner again and answers an error when the second read also fails', async () => {
        redis.get.mockRejectedValue(REFUSED)

        expect(await refusedCode()).toBe(AUTH_ERROR_CODES.INTERNAL)

        expect(redis.setRevocation).toHaveBeenCalledWith(
          KEY,
          '{"userId":"user-1","tenantId":"tenant-1"}',
          900
        )
      })

      // The rewrite is best effort: a refused rewrite does not replace the error the logout answers.
      it('answers the error when the rewrite is refused too', async () => {
        redis.get.mockRejectedValue(REFUSED)
        redis.setRevocation.mockRejectedValue(REFUSED)

        expect(await refusedCode()).toBe(AUTH_ERROR_CODES.INTERNAL)
      })

      // The first refusal and the follow-up are reported without the key or the owner.
      it('reports the refusal without naming the key or the owner', async () => {
        redis.get.mockResolvedValue('{"userId":"user-1"}')

        await refusedCode()

        expectEvent(warned, 'AUTH_STORE_DEGRADED', CLEARED, [KEY, 'user-1'])
      })
    })
  })
})
