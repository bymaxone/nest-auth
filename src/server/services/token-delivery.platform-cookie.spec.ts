/**
 * @fileoverview `TokenDeliveryService` on the platform plane in cookie delivery.
 *
 * @layer Test
 */

import type { Request, Response } from 'express'

import { resolveOptions } from '../config/resolved-options'
import type { PlatformAuthResult } from '../interfaces/auth-result.interface'
import { TokenDeliveryService } from './token-delivery.service'

function service(
  tokenDelivery: 'bearer' | 'cookie',
  mfa: 'optional' | 'required' = 'optional'
): TokenDeliveryService {
  return new TokenDeliveryService(
    resolveOptions({
      ...(mfa === 'required'
        ? { mfa: { encryptionKey: Buffer.alloc(32, 7).toString('base64'), issuer: 'Acme' } }
        : {}),
      jwt: {
        secret: 'kT3vQ8mZp1Lx9RwYb6NcHs2EdUo7GfJa5VnMiXq4tBeKy0AzWr',
        accessExpiresIn: '15m',
        refreshExpiresInDays: 7,
        absoluteSessionLifetimeDays: 30
      },
      roles: { hierarchy: { ADMIN: [] }, platformHierarchy: { ADMIN: [] } },
      rateLimit: { clientIpSource: 'peer' },
      tokenDelivery: 'bearer',
      platform: {
        enabled: true,
        mfa,
        tokenDelivery,
        trustedOrigins: ['https://admin.example.com'],
        cookies: {
          accessTokenName: 'pat',
          refreshTokenName: 'prt',
          accessCookiePath: '/',
          refreshCookiePath: '/auth/platform',
          mfaTempCookiePath: '/auth/platform/mfa'
        }
      }
    })
  )
}

const RESULT = Object.assign(Object.create(null), {
  admin: { id: 'a1', mfaEnabled: false },
  accessToken: 'access.jwt',
  rawRefreshToken: 'raw-refresh'
}) as PlatformAuthResult

function req(init: Record<string, unknown>): Request {
  return Object.assign(Object.create(null), init)
}

function res() {
  const r = { cookie: jest.fn(), clearCookie: jest.fn() }
  return { r, as: Object.assign(Object.create(null), r) as Response }
}

describe('TokenDeliveryService, platform cookie delivery', () => {
  describe('extractPlatformAccessToken', () => {
    // Scenario: cookie delivery with the header and the cookie both present. Expected: the cookie, never the header.
    it('reads the access cookie and ignores the Authorization header', () => {
      const request = req({
        cookies: { pat: 'from-cookie' },
        headers: { authorization: 'Bearer h' }
      })

      expect(service('cookie').extractPlatformAccessToken(request)).toBe('from-cookie')
    })

    // Scenario: cookie delivery with only a header. Expected: nothing.
    it('does not fall back to the header', () => {
      const request = req({ cookies: {}, headers: { authorization: 'Bearer h' } })

      expect(service('cookie').extractPlatformAccessToken(request)).toBeUndefined()
    })

    // Scenario: bearer delivery with a cookie and a header. Expected: the header wins.
    it('keeps reading the header in bearer delivery', () => {
      const request = req({ cookies: { pat: 'c' }, headers: { authorization: 'Bearer h' } })

      expect(service('bearer').extractPlatformAccessToken(request)).toBe('h')
    })
  })

  describe('extractPlatformRefreshToken', () => {
    // Scenario: cookie delivery with a body token and a cookie. Expected: the cookie, never the body.
    it('reads the refresh cookie and ignores the body', () => {
      const request = req({ cookies: { prt: 'from-cookie' }, body: { refreshToken: 'from-body' } })

      expect(service('cookie').extractPlatformRefreshToken(request)).toBe('from-cookie')
    })

    // Scenario: cookie delivery with only a body token. Expected: nothing, and no 400 for the body.
    it('ignores a body token, even a malformed one', () => {
      const request = req({ cookies: {}, body: { refreshToken: 42 } })

      expect(service('cookie').extractPlatformRefreshToken(request)).toBeUndefined()
    })

    // Scenario: a cookie longer than the cap. Expected: treated as absent.
    it.each([
      [2048, 'x'.repeat(2048)],
      [2049, undefined]
    ])('judges a refresh cookie of %i characters', (length, expected) => {
      const request = req({ cookies: { prt: 'x'.repeat(length) } })

      expect(service('cookie').extractPlatformRefreshToken(request)).toBe(expected)
    })

    // Scenario: bearer delivery. Expected: the body token is read.
    it('keeps reading the body in bearer delivery', () => {
      const request = req({ cookies: { prt: 'c' }, body: { refreshToken: 'b' } })

      expect(service('bearer').extractPlatformRefreshToken(request)).toBe('b')
    })
  })

  // Scenario: the temp token is read from its cookie only.
  it('reads the MFA temp token from its cookie and ignores the body', () => {
    const request = req({
      cookies: { platform_mfa_temp_token: 'tmp' },
      body: { mfaTempToken: 'body' }
    })

    expect(service('cookie').extractPlatformMfaTempToken(request)).toBe('tmp')
    expect(service('cookie').extractPlatformMfaTempToken(req({ cookies: {} }))).toBeUndefined()
  })

  // Scenario: login in cookie delivery. Expected: two cookies set and a body with the admin and no token.
  it('sets both cookies and answers with the admin only', () => {
    const { r, as } = res()

    const body = service('cookie').deliverPlatformCookieResponse(as, RESULT)

    expect(body).toEqual({ admin: RESULT.admin, mfaEnrollmentRequired: false })
    expect(r.cookie.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      ['pat', 'access.jwt'],
      ['prt', 'raw-refresh']
    ])
    expect(JSON.stringify(body)).not.toContain('raw-refresh')
  })

  // Scenario: platform.mfa is 'required'. Expected: the cookie-delivery body flags an administrator
  // without a second factor and not one with it, from the account in hand and not from a token.
  it.each([
    [false, true],
    [true, false]
  ])('flags enrolment in the cookie body for mfaEnabled=%s under required', (mfaEnabled, flag) => {
    const { as } = res()

    const body = service('cookie', 'required').deliverPlatformCookieResponse(as, {
      ...RESULT,
      admin: { ...RESULT.admin, mfaEnabled }
    })

    expect(body.mfaEnrollmentRequired).toBe(flag)
  })

  // Scenario: an MFA challenge in cookie delivery. Expected: the temp token in its cookie, not in the body.
  it('puts the temp token in its cookie and answers mfaRequired only', () => {
    const { r, as } = res()

    const body = service('cookie').deliverPlatformMfaChallenge(as, {
      mfaRequired: true,
      mfaTempToken: 'tmp'
    })

    expect(body).toEqual({ mfaRequired: true })
    expect(r.cookie).toHaveBeenCalledWith(
      'platform_mfa_temp_token',
      'tmp',
      expect.objectContaining({ path: '/auth/platform/mfa', maxAge: 300_000 })
    )
  })

  // Scenario: clears. Expected: each clear names its cookie.
  it('clears the session cookies and the temp cookie', () => {
    const { r, as } = res()

    service('cookie').clearPlatformSession(as)
    service('cookie').clearPlatformMfaTemp(as)

    expect(r.clearCookie.mock.calls.map((c) => c[0])).toEqual([
      'pat',
      'prt',
      'platform_mfa_temp_token'
    ])
  })

  describe('mfaEnrollmentRequired in the bearer answer', () => {
    // Scenario: platform.mfa is 'required'. Expected: true for an administrator without a second
    // factor, false for one with it. Why: the client routes the first to enrolment.
    it.each([
      [false, true],
      [true, false]
    ])('reports it for mfaEnabled=%s as %s', (mfaEnabled, flag) => {
      const result = service('bearer', 'required').deliverPlatformAuthResponse({
        ...RESULT,
        admin: { ...RESULT.admin, mfaEnabled }
      })

      expect(result.mfaEnrollmentRequired).toBe(flag)
    })
  })
})
