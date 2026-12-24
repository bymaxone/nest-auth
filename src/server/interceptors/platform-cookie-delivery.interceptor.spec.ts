/**
 * @fileoverview The interceptor that moves platform credentials between body and cookies.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import type { CallHandler } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host'
import { lastValueFrom, of, throwError } from 'rxjs'

import { resolveOptions } from '../config/resolved-options'
import type { PlatformCookieDeliveryRole } from '../decorators/platform-cookie-delivery.decorator'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { TokenDeliveryService } from '../services/token-delivery.service'
import { PlatformCookieDeliveryInterceptor } from './platform-cookie-delivery.interceptor'

const SECRET = 'kT3vQ8mZp1Lx9RwYb6NcHs2EdUo7GfJa5VnMiXq4tBeKy0AzWr'
const SESSION = { admin: { id: 'a1' }, accessToken: 'at', refreshToken: 'rt' }

function build(mode: 'bearer' | 'cookie', role: PlatformCookieDeliveryRole | undefined) {
  const delivery = {
    clearPlatformSession: jest.fn(),
    clearPlatformMfaTemp: jest.fn(),
    deliverPlatformCookieResponse: jest.fn().mockReturnValue({ admin: SESSION.admin }),
    deliverPlatformMfaChallenge: jest.fn().mockReturnValue({ mfaRequired: true }),
    extractPlatformMfaTempToken: jest.fn()
  }
  const reflector = new Reflector()
  jest.spyOn(reflector, 'get').mockReturnValue(role)
  const interceptor = new PlatformCookieDeliveryInterceptor(
    reflector,
    Object.assign(Object.create(TokenDeliveryService.prototype), delivery),
    resolveOptions({
      jwt: { secret: SECRET },
      roles: { hierarchy: { ADMIN: [] }, platformHierarchy: { ADMIN: [] } },
      rateLimit: { clientIpSource: 'peer' },
      platform: {
        enabled: true,
        tokenDelivery: mode,
        trustedOrigins: ['https://admin.example.com']
      }
    })
  )
  return { interceptor, delivery }
}

function context(request: Record<string, unknown> = {}) {
  const response = {}
  const ctx = new ExecutionContextHost([request, response])
  return { ctx, response, request }
}

const handler = (value: unknown): CallHandler => ({ handle: () => of(value) })

describe('PlatformCookieDeliveryInterceptor', () => {
  // Scenario: boot in each delivery. Expected: cookie delivery warns once about the cookie parser;
  // bearer delivery says nothing.
  it.each([
    ['cookie', 1],
    ['bearer', 0]
  ] as const)('in %s delivery, boot logs %i warning(s)', (mode, calls) => {
    const { interceptor } = build(mode, undefined)
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)

    interceptor.onModuleInit()

    expect(warn).toHaveBeenCalledTimes(calls)
    if (calls > 0) {
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(
          'cookie-parser (or an equivalent) must be mounted before the routes'
        )
      )
    }
    warn.mockRestore()
  })

  // Scenario: bearer delivery, and a route with no role in cookie delivery. Expected: the handler's answer untouched.
  it.each([
    ['bearer', 'issue'],
    ['bearer', 'end'],
    ['bearer', 'challenge'],
    ['cookie', undefined]
  ] as const)('leaves %s delivery with role %s alone', async (mode, role) => {
    const { interceptor, delivery } = build(mode, role)
    const { ctx } = context({ body: { mfaTempToken: 'x' } })

    const answer = await lastValueFrom(interceptor.intercept(ctx, handler(SESSION)))

    expect(answer).toBe(SESSION)
    expect(Object.values(delivery).every((fn) => fn.mock.calls.length === 0)).toBe(true)
  })

  // Scenario: an issue route answers with tokens. Expected: cookies set, tokens out of the body.
  it('turns a session answer into cookies and a body with the admin only', async () => {
    const { interceptor, delivery } = build('cookie', 'issue')
    const { ctx, response } = context()

    const answer = await lastValueFrom(interceptor.intercept(ctx, handler(SESSION)))

    expect(answer).toEqual({ admin: SESSION.admin })
    expect(delivery.deliverPlatformCookieResponse).toHaveBeenCalledWith(response, {
      admin: SESSION.admin,
      accessToken: 'at',
      rawRefreshToken: 'rt'
    })
    expect(delivery.clearPlatformMfaTemp).not.toHaveBeenCalled()
  })

  // Scenario: a login that needs a second factor. Expected: the temp token goes to its cookie, out of the body.
  it('turns a challenge answer into the temp cookie and mfaRequired only', async () => {
    const { interceptor, delivery } = build('cookie', 'issue')
    const { ctx, response } = context()

    const answer = await lastValueFrom(
      interceptor.intercept(ctx, handler({ mfaRequired: true, mfaTempToken: 'tmp' }))
    )

    expect(answer).toEqual({ mfaRequired: true })
    expect(delivery.deliverPlatformMfaChallenge).toHaveBeenCalledWith(response, {
      mfaRequired: true,
      mfaTempToken: 'tmp'
    })
  })

  // Scenario: an answer that is neither (or not an object), and a half-formed one. Expected: passed through.
  it.each([
    [undefined],
    [null],
    ['text'],
    [{ other: 1 }],
    [{ accessToken: 'a' }],
    [{ mfaRequired: true }],
    [{ accessToken: 1, refreshToken: 'rt' }],
    [{ mfaRequired: false, mfaTempToken: 'tmp' }]
  ])('passes the answer %p through', async (value) => {
    const { interceptor, delivery } = build('cookie', 'issue')

    const answer = await lastValueFrom(interceptor.intercept(context().ctx, handler(value)))

    expect(answer).toBe(value)
    expect(delivery.deliverPlatformCookieResponse).not.toHaveBeenCalled()
    expect(delivery.deliverPlatformMfaChallenge).not.toHaveBeenCalled()
  })

  // Scenario: a login or refresh (not the challenge) whose body carries a field named mfaTempToken.
  // Expected: no cookie is read and nothing is refused; only the challenge route owns that field.
  it('does not read the temp cookie or refuse a body field on a route that is not the challenge', async () => {
    const { interceptor, delivery } = build('cookie', 'issue')
    const { ctx } = context({ body: { mfaTempToken: 'x' } })

    const answer = await lastValueFrom(interceptor.intercept(ctx, handler(SESSION)))

    expect(answer).toEqual({ admin: SESSION.admin })
    expect(delivery.extractPlatformMfaTempToken).not.toHaveBeenCalled()
  })

  // Scenario: a login that fails with a refused temp token. Expected: the temp cookie is left alone,
  // because only the challenge route sets it from a temp token it read.
  it('does not clear the temp cookie when a route that is not the challenge fails', async () => {
    const { interceptor, delivery } = build('cookie', 'issue')
    const failing: CallHandler = {
      handle: () => throwError(() => new AuthException(AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID))
    }

    await expect(
      lastValueFrom(interceptor.intercept(context({ body: {} }).ctx, failing))
    ).rejects.toBeInstanceOf(AuthException)

    expect(delivery.clearPlatformMfaTemp).not.toHaveBeenCalled()
  })

  describe('challenge', () => {
    // Scenario: the cookie holds the temp token, the body only the code. Expected: the handler sees both; the cookie is cleared.
    it('hands the cookie token to the handler and clears it on success', async () => {
      const { interceptor, delivery } = build('cookie', 'challenge')
      delivery.extractPlatformMfaTempToken.mockReturnValue('tmp')
      const { ctx, request } = context({ body: { code: '123456' } })

      await lastValueFrom(interceptor.intercept(ctx, handler(SESSION)))

      expect(request['body']).toEqual({ code: '123456', mfaTempToken: 'tmp' })
      expect(delivery.clearPlatformMfaTemp).toHaveBeenCalledTimes(1)
    })

    // Scenario: no body object at all. Expected: one is made.
    it.each([[undefined], [null]])('makes a body when the request has %p', async (body) => {
      const { interceptor, delivery } = build('cookie', 'challenge')
      delivery.extractPlatformMfaTempToken.mockReturnValue('tmp')
      const { ctx, request } = context({ body })

      await lastValueFrom(interceptor.intercept(ctx, handler(SESSION)))

      expect(request['body']).toEqual({ mfaTempToken: 'tmp' })
    })

    // Scenario: no cookie. Expected: the body is left as it was, so the handler refuses the missing token.
    it('leaves the body alone when there is no cookie', async () => {
      const { interceptor, delivery } = build('cookie', 'challenge')
      delivery.extractPlatformMfaTempToken.mockReturnValue(undefined)
      const body = { code: '123456' }
      const { ctx, request } = context({ body })

      await lastValueFrom(interceptor.intercept(ctx, handler(SESSION)))

      expect(request['body']).toBe(body)
    })

    // Scenario: the temp token in the body. Expected: 400 auth.validation before the handler runs, cookie or not.
    it.each([
      ['in-body', 'tmp'],
      ['in-body', undefined]
    ])('refuses the temp token in the body (%s, cookie %p)', (_label, cookie) => {
      const { interceptor, delivery } = build('cookie', 'challenge')
      delivery.extractPlatformMfaTempToken.mockReturnValue(cookie)
      const next = jest.fn()
      const { ctx } = context({ body: { code: '123456', mfaTempToken: 'in-body' } })

      expect(() => interceptor.intercept(ctx, { handle: next })).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            error: expect.objectContaining({
              code: AUTH_ERROR_CODES.VALIDATION,
              details: [
                {
                  field: 'mfaTempToken',
                  message:
                    'mfaTempToken must not be sent in the body when platform.tokenDelivery is cookie'
                }
              ]
            })
          })
        })
      )
      expect(next).not.toHaveBeenCalled()
    })

    // Scenario: a wrong code (the handler fails). Expected: the temp cookie stays, so the retry inside its five minutes works.
    it('keeps the temp cookie when the handler fails', async () => {
      const { interceptor, delivery } = build('cookie', 'challenge')
      const failing: CallHandler = { handle: () => throwError(() => new Error('wrong code')) }

      await expect(
        lastValueFrom(interceptor.intercept(context({ body: {} }).ctx, failing))
      ).rejects.toThrow('wrong code')

      expect(delivery.clearPlatformMfaTemp).not.toHaveBeenCalled()
    })

    // Scenario: the temp token is dead. Expected: its cookie is cleared (a retry can never work) and the error is rethrown.
    it('clears the temp cookie when the token is refused as invalid', async () => {
      const { interceptor, delivery } = build('cookie', 'challenge')
      const failing: CallHandler = {
        handle: () => throwError(() => new AuthException(AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID))
      }

      await expect(
        lastValueFrom(interceptor.intercept(context({ body: {} }).ctx, failing))
      ).rejects.toBeInstanceOf(AuthException)

      expect(delivery.clearPlatformMfaTemp).toHaveBeenCalledTimes(1)
      expect(delivery.clearPlatformSession).not.toHaveBeenCalled()
    })

    // Scenario: an invalid code and a lock. Expected: the temp cookie stays so the user can retry or wait out the lock.
    it.each([[AUTH_ERROR_CODES.MFA_INVALID_CODE], [AUTH_ERROR_CODES.ACCOUNT_LOCKED]])(
      'keeps the temp cookie on %s',
      async (code) => {
        const { interceptor, delivery } = build('cookie', 'challenge')
        const failing: CallHandler = { handle: () => throwError(() => new AuthException(code)) }

        await expect(
          lastValueFrom(interceptor.intercept(context({ body: {} }).ctx, failing))
        ).rejects.toBeInstanceOf(AuthException)

        expect(delivery.clearPlatformMfaTemp).not.toHaveBeenCalled()
      }
    )
  })

  describe('end', () => {
    // Scenario: the session ends. Expected: the cookies are cleared and the answer is untouched.
    it('clears the cookies after the handler succeeds', async () => {
      const { interceptor, delivery } = build('cookie', 'end')

      const answer = await lastValueFrom(interceptor.intercept(context().ctx, handler(undefined)))

      expect(answer).toBeUndefined()
      expect(delivery.clearPlatformSession).toHaveBeenCalledTimes(1)
      expect(delivery.clearPlatformMfaTemp).toHaveBeenCalledTimes(1)
    })

    // Scenario: the handler refuses (a wrong MFA code, a lock, a store that cannot write). Expected:
    // the cookies stay, because the session is still alive on the server and the client must retry.
    it('keeps the cookies when the handler fails, and rethrows', async () => {
      const { interceptor, delivery } = build('cookie', 'end')
      const failing: CallHandler = { handle: () => throwError(() => new Error('refused')) }

      await expect(lastValueFrom(interceptor.intercept(context().ctx, failing))).rejects.toThrow(
        'refused'
      )

      expect(delivery.clearPlatformSession).not.toHaveBeenCalled()
      expect(delivery.clearPlatformMfaTemp).not.toHaveBeenCalled()
    })
  })
})
