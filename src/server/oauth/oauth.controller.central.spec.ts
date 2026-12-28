/**
 * @fileoverview `OAuthController` in the central callback mode: the callback redirects to the host the flow
 * started on and touches no state cookie, and the handoff route redeems the code there.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import { GUARDS_METADATA, INTERCEPTORS_METADATA } from '@nestjs/common/constants'
import { Test } from '@nestjs/testing'
import type { Request, Response } from 'express'

import { expectEvent } from '../__tests__/log-events'
import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import type { ResolvedCentralCallback } from '../config/oauth-central-callback-options'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_RATE_LIMIT_KEY } from '../decorators/auth-rate-limit.decorator'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { TrustedOriginGuard } from '../guards/trusted-origin.guard'
import { NoReferrerInterceptor } from '../interceptors/no-referrer.interceptor'
import { TokenDeliveryService } from '../services/token-delivery.service'
import { CentralCallbackGuard } from './central-callback.guard'
import { partial } from './__tests__/partial'
import { OAuthCallbackFlow } from './oauth-callback-flow'
import { OAuthController } from './oauth.controller'
import { OAuthService } from './oauth.service'

const service = {
  initiateOAuth: jest.fn(),
  handleCallback: jest.fn(),
  handleCentralCallback: jest.fn(),
  redeemHandoff: jest.fn(),
  signInWithIdToken: jest.fn(),
  issueIdTokenNonce: jest.fn()
}
const delivery = { deliverAuthResponse: jest.fn() }
/** Every route handler of the controller except `handoff`, by name; the provider routes are among them. */
function otherHandlers(): Array<[string, object]> {
  const out: Array<[string, object]> = []
  for (const name of Object.getOwnPropertyNames(OAuthController.prototype)) {
    const value: unknown = Object.getOwnPropertyDescriptor(OAuthController.prototype, name)?.value
    if (name !== 'constructor' && name !== 'handoff' && typeof value === 'function') {
      out.push([name, value])
    }
  }
  expect(out.map(([name]) => name)).toEqual(
    expect.arrayContaining(['initiate', 'callback', 'nonce', 'token'])
  )
  return out
}

const CODE = 'a'.repeat(64)
const STATE = 's'.repeat(64)

describe('OAuthController in the central callback mode', () => {
  let controller: OAuthController
  let oauth: Record<string, unknown>
  const res = partial<Response>({
    redirect: jest.fn(),
    cookie: jest.fn(),
    clearCookie: jest.fn()
  })
  const req = (cookies: Record<string, string> = {}): Request =>
    ({
      ip: '1.2.3.4',
      headers: { 'user-agent': 'UA' },
      cookies,
      protocol: 'https',
      host: 'app.example.com'
    }) as Request

  async function build(): Promise<void> {
    const module = await Test.createTestingModule({
      controllers: [OAuthController],
      providers: [
        { provide: OAuthService, useValue: service },
        { provide: TokenDeliveryService, useValue: delivery },
        OAuthCallbackFlow,
        {
          provide: BYMAX_AUTH_OPTIONS,
          useValue: partial<ResolvedOptions>({
            routePrefix: 'auth',
            secureCookies: true,
            cookies: partial<ResolvedOptions['cookies']>({}),
            oauth: partial<NonNullable<ResolvedOptions['oauth']>>({
              centralCallback: partial<ResolvedCentralCallback>({
                enabled: true,
                allowedHosts: ['app.example.com']
              }),
              ...oauth
            })
          })
        }
      ]
    })
      .overrideGuard(TrustedOriginGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(AuthRateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile()
    controller = module.get(OAuthController)
  }

  beforeEach(async () => {
    jest.resetAllMocks()
    oauth = {}
    await build()
  })

  describe('the callback', () => {
    it('redirects to the address the service answers and reads no state cookie', async () => {
      service.handleCentralCallback.mockResolvedValue(
        'https://app.example.com/auth/oauth/handoff?code=x'
      )

      const out = await controller.callback(
        'google',
        { code: 'c', state: STATE } as never,
        req(),
        res
      )

      expect(out).toBeUndefined()
      expect(service.handleCentralCallback).toHaveBeenCalledWith('google', 'c', STATE, {
        ip: '1.2.3.4',
        userAgent: 'UA',
        headers: { 'user-agent': 'UA' }
      })
      expect(res.redirect).toHaveBeenCalledWith('https://app.example.com/auth/oauth/handoff?code=x')
      expect(res.clearCookie).not.toHaveBeenCalled()
      expect(service.handleCallback).not.toHaveBeenCalled()
    })

    it('does not clear a state cookie that happens to be present', async () => {
      service.handleCentralCallback.mockResolvedValue('https://app.example.com/x')
      await controller.callback(
        'google',
        { code: 'c', state: STATE } as never,
        req({ oauth_state: STATE }),
        res
      )
      expect(res.clearCookie).not.toHaveBeenCalled()
    })

    it('passes no code when the provider answered with an error, even if it sent one', async () => {
      service.handleCentralCallback.mockResolvedValue(
        'https://app.example.com/login?error=oauth_failed'
      )

      await controller.callback(
        'google',
        { code: 'c', state: STATE, error: 'access_denied' } as never,
        req(),
        res
      )

      expect(service.handleCentralCallback.mock.calls[0]?.[1]).toBeUndefined()
    })

    it('writes the provider error to the log, and names no provider', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
      service.handleCentralCallback.mockResolvedValue('https://app.example.com/x')

      await controller.callback(
        'google',
        { state: STATE, error: 'access_denied' } as never,
        req(),
        res
      )

      expectEvent(warn, 'AUTH_OAUTH_PROVIDER_ERROR', { error: 'access_denied' }, ['google'])
      warn.mockRestore()
    })

    it('writes no provider error when the provider sent none', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
      service.handleCentralCallback.mockResolvedValue('https://app.example.com/x')

      await controller.callback('google', { code: 'c', state: STATE } as never, req(), res)

      expect(warn).not.toHaveBeenCalled()
      warn.mockRestore()
    })

    it('passes no code when the provider sent none', async () => {
      service.handleCentralCallback.mockResolvedValue('https://app.example.com/x')
      await controller.callback('google', { state: STATE } as never, req(), res)
      expect(service.handleCentralCallback.mock.calls[0]?.[1]).toBeUndefined()
    })

    it('sends a failure to the configured error page', async () => {
      oauth = { errorRedirectUrl: '/login' }
      await build()
      service.handleCentralCallback.mockRejectedValue(
        new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
      )

      await controller.callback('google', { code: 'c', state: STATE } as never, req(), res)

      expect(res.redirect).toHaveBeenCalledWith('/login?error=oauth_failed')
    })

    it('rethrows a failure when no error page is configured', async () => {
      const failure = new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
      service.handleCentralCallback.mockRejectedValue(failure)
      await expect(
        controller.callback('google', { code: 'c', state: STATE } as never, req(), res)
      ).rejects.toBe(failure)
    })
  })

  describe('the handoff route', () => {
    it('redeems the code with the state cookie and spends that cookie', async () => {
      service.redeemHandoff.mockResolvedValue({ user: { id: 'u' } })
      delivery.deliverAuthResponse.mockReturnValue({ user: { id: 'u' } })

      const out = await controller.handoff({ code: CODE }, req({ oauth_state: STATE }), res)

      expect(out).toEqual({ user: { id: 'u' } })
      expect(service.redeemHandoff).toHaveBeenCalledWith(CODE, expect.anything(), STATE, {
        ip: '1.2.3.4',
        userAgent: 'UA'
      })
      expect(res.clearCookie).toHaveBeenCalledTimes(1)
      expect(res.clearCookie).toHaveBeenCalledWith(
        'oauth_state',
        expect.objectContaining({ httpOnly: true, path: '/' })
      )
    })

    it('passes an empty user agent when the request carries none', async () => {
      service.redeemHandoff.mockResolvedValue({ user: { id: 'u' } })
      delivery.deliverAuthResponse.mockReturnValue({})
      const bare = { ...req(), headers: {} } as Request

      await controller.handoff({ code: CODE }, bare, res)

      expect(service.redeemHandoff).toHaveBeenCalledWith(CODE, bare, undefined, {
        ip: '1.2.3.4',
        userAgent: ''
      })
    })

    it('cuts a user agent longer than 512 characters', async () => {
      service.redeemHandoff.mockResolvedValue({ user: { id: 'u' } })
      delivery.deliverAuthResponse.mockReturnValue({})
      const long = { ...req(), headers: { 'user-agent': 'u'.repeat(600) } } as Request

      await controller.handoff({ code: CODE }, long, res)

      expect(service.redeemHandoff).toHaveBeenCalledWith(CODE, long, undefined, {
        ip: '1.2.3.4',
        userAgent: 'u'.repeat(512)
      })
    })

    it('redeems without a cookie and clears none', async () => {
      service.redeemHandoff.mockResolvedValue({ user: { id: 'u' } })
      delivery.deliverAuthResponse.mockReturnValue({})

      await controller.handoff({ code: CODE }, req(), res)

      expect(service.redeemHandoff.mock.calls[0]?.[2]).toBeUndefined()
      expect(res.clearCookie).not.toHaveBeenCalled()
    })

    it('follows the success redirect when one is configured', async () => {
      oauth = { successRedirectUrl: '/app' }
      await build()
      service.redeemHandoff.mockResolvedValue({ user: { id: 'u' } })
      delivery.deliverAuthResponse.mockReturnValue({})

      expect(await controller.handoff({ code: CODE }, req(), res)).toBeUndefined()
      expect(res.redirect).toHaveBeenCalledWith('/app')
    })

    it('hands an MFA challenge to the client, with the temp cookie', async () => {
      service.redeemHandoff.mockResolvedValue({ mfaRequired: true, mfaTempToken: 'tmp' })

      const out = await controller.handoff({ code: CODE }, req(), res)

      expect(out).toEqual({ mfaRequired: true, mfaTempToken: 'tmp' })
      expect(res.cookie).toHaveBeenCalledWith(
        'mfa_temp_token',
        'tmp',
        expect.objectContaining({ httpOnly: true })
      )
      expect(delivery.deliverAuthResponse).not.toHaveBeenCalled()
    })

    it('redirects an MFA challenge to the configured page', async () => {
      oauth = { mfaRedirectUrl: '/mfa' }
      await build()
      service.redeemHandoff.mockResolvedValue({ mfaRequired: true, mfaTempToken: 'tmp' })

      expect(await controller.handoff({ code: CODE }, req(), res)).toBeUndefined()
      expect(res.redirect).toHaveBeenCalledWith('/mfa')
    })

    it('sends a refusal to the error page, and the cookie is spent all the same', async () => {
      oauth = { errorRedirectUrl: '/login' }
      await build()
      service.redeemHandoff.mockRejectedValue(new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED))

      await controller.handoff({ code: CODE }, req({ oauth_state: STATE }), res)

      expect(res.redirect).toHaveBeenCalledWith('/login?error=oauth_failed')
      expect(res.clearCookie).toHaveBeenCalledTimes(1)
      expect(res.clearCookie).toHaveBeenCalledWith(
        'oauth_state',
        expect.objectContaining({ httpOnly: true, path: '/' })
      )
    })

    it('lets an unavailable store through as the error it is', async () => {
      const outage = new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
      service.redeemHandoff.mockRejectedValue(outage)
      await expect(controller.handoff({ code: CODE }, req(), res)).rejects.toBe(outage)
    })

    it('hides the handoff route behind the mode guard, and only that route', () => {
      expect(Reflect.getMetadata(GUARDS_METADATA, OAuthController.prototype.handoff)).toEqual([
        CentralCallbackGuard
      ])
      expect(Reflect.getMetadata(GUARDS_METADATA, OAuthController)).not.toContain(
        CentralCallbackGuard
      )
      for (const [name, handler] of otherHandlers()) {
        expect([name, Reflect.getMetadata(GUARDS_METADATA, handler)]).toEqual([name, undefined])
      }
    })

    it('stamps no-referrer on the handoff route alone', () => {
      expect(Reflect.getMetadata(INTERCEPTORS_METADATA, OAuthController.prototype.handoff)).toEqual(
        [NoReferrerInterceptor]
      )
      expect(Reflect.getMetadata(INTERCEPTORS_METADATA, OAuthController) ?? []).not.toContain(
        NoReferrerInterceptor
      )
      for (const [name, handler] of otherHandlers()) {
        expect([name, Reflect.getMetadata(INTERCEPTORS_METADATA, handler)]).toEqual([
          name,
          undefined
        ])
      }
    })

    it('declares the handoff throttle under both decorators', () => {
      const handler = OAuthController.prototype.handoff
      expect(Reflect.getMetadata(AUTH_RATE_LIMIT_KEY, handler)).toEqual({ limit: 10, ttl: 60_000 })
      expect(Reflect.getMetadata('THROTTLER:LIMITdefault', handler)).toBe(10)
      expect(Reflect.getMetadata('THROTTLER:TTLdefault', handler)).toBe(60_000)
    })

    it('declares the handoff route ahead of every provider route', () => {
      const names = Object.getOwnPropertyNames(OAuthController.prototype)
      for (const provider of ['initiate', 'callback', 'nonce', 'token']) {
        expect(names.indexOf('handoff')).toBeGreaterThanOrEqual(0)
        expect(names.indexOf(provider)).toBeGreaterThanOrEqual(0)
        expect(names.indexOf('handoff')).toBeLessThan(names.indexOf(provider))
      }
    })
  })
})
