/**
 * @fileoverview Tests for the bound on a refresh token carried by cookie in `TokenDeliveryService`.
 */

import { Test } from '@nestjs/testing'
import type { Request } from 'express'

import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { TokenDeliveryService } from './token-delivery.service'

const MAX_LENGTH = 2048

async function build(tokenDelivery: 'cookie' | 'both'): Promise<TokenDeliveryService> {
  const options = {
    tokenDelivery,
    jwt: { accessCookieMaxAgeMs: 900_000, refreshExpiresInDays: 7, algorithm: 'HS256' },
    cookies: {
      accessTokenName: 'access_token',
      refreshTokenName: 'refresh_token',
      sessionSignalName: 'has_session',
      refreshCookiePath: '/auth/refresh',
      sameSite: 'lax'
    }
  }
  const module = await Test.createTestingModule({
    providers: [TokenDeliveryService, { provide: BYMAX_AUTH_OPTIONS, useValue: options }]
  }).compile()
  return module.get(TokenDeliveryService)
}

function requestWithBag(bag: unknown, body: unknown = {}): Request {
  return { cookies: bag, headers: {}, body } as unknown as Request
}

function requestWith(cookie: unknown, body: unknown = {}): Request {
  return requestWithBag({ refresh_token: cookie }, body)
}

describe.each(['cookie', 'both'] as const)('the refresh cookie in %s delivery', (delivery) => {
  it('refuses a cookie over the bound with a validation error naming the field', async () => {
    const service = await build(delivery)

    let thrown: unknown
    try {
      service.extractRefreshToken(requestWith('a'.repeat(MAX_LENGTH + 1)))
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(AuthException)
    expect(thrown).toMatchObject({
      response: {
        error: {
          code: AUTH_ERROR_CODES.VALIDATION,
          details: [
            {
              field: 'refreshToken',
              message: 'refreshToken must be a string of 1 to 2048 characters'
            }
          ]
        }
      }
    })
  })

  it('returns a cookie of exactly the bound', async () => {
    const service = await build(delivery)
    const token = 'a'.repeat(MAX_LENGTH)

    expect(service.extractRefreshToken(requestWith(token))).toBe(token)
  })

  it('returns an empty cookie as it is, which no caller treats as a token', async () => {
    const service = await build(delivery)

    expect(service.extractRefreshToken(requestWith(''))).toBe('')
  })

  it('refuses an oversize cookie even when the body carries a valid token', async () => {
    const service = await build(delivery)
    const oversize = requestWith('a'.repeat(MAX_LENGTH + 1), { refreshToken: 'valid-token' })

    expect(() => service.extractRefreshToken(oversize)).toThrow(AuthException)
  })
})

describe.each(['cookie', 'both'] as const)('the logout token in %s delivery', (delivery) => {
  it('reads a cookie over the bound as no token', async () => {
    const service = await build(delivery)

    expect(
      service.extractLogoutRefreshToken(requestWith('a'.repeat(MAX_LENGTH + 1)))
    ).toBeUndefined()
  })

  it('returns a cookie of exactly the bound, and an empty one unchanged', async () => {
    const service = await build(delivery)
    const token = 'a'.repeat(MAX_LENGTH)

    expect(service.extractLogoutRefreshToken(requestWith(token))).toBe(token)
    expect(service.extractLogoutRefreshToken(requestWith(''))).toBe('')
  })
})

describe('the logout token in both delivery, with the cookie discarded', () => {
  it('falls back to the body, and still refuses a body value over the bound', async () => {
    const service = await build('both')

    expect(
      service.extractLogoutRefreshToken(
        requestWith('a'.repeat(MAX_LENGTH + 1), { refreshToken: 'valid-token' })
      )
    ).toBe('valid-token')
    expect(() =>
      service.extractLogoutRefreshToken(
        requestWith('a'.repeat(MAX_LENGTH + 1), { refreshToken: 'b'.repeat(MAX_LENGTH + 1) })
      )
    ).toThrow(AuthException)
  })
})

describe('a request without a cookie bag in both delivery', () => {
  // Scenario: no cookie parser ran, so the bag is `undefined` or `null`. Expected: the body token
  // is used and nothing throws.
  it.each([undefined, null])('falls back to the body when the bag is %p', async (bag) => {
    const service = await build('both')
    const req = requestWithBag(bag, { refreshToken: 'body-only-token' })

    expect(service.extractRefreshToken(req)).toBe('body-only-token')
  })

  // Scenario: the bag is absent while `Object.prototype` carries a string under the cookie name.
  // Expected: the planted value is never read, so the body token is used.
  it.each([undefined, null])('ignores a prototype value when the bag is %p', async (bag) => {
    const service = await build('both')
    const req = requestWithBag(bag, { refreshToken: 'body-only-token' })
    Object.defineProperty(Object.prototype, 'refresh_token', {
      value: 'planted',
      configurable: true
    })

    try {
      expect(service.extractRefreshToken(req)).toBe('body-only-token')
    } finally {
      Reflect.deleteProperty(Object.prototype, 'refresh_token')
    }
  })
})
