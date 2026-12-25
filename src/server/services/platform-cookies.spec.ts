/**
 * @fileoverview The platform cookies: attributes of a set, the matching clear, and the reads.
 *
 * @layer Test
 */

import type { Request, Response } from 'express'

import { resolveOptions } from '../config/resolved-options'
import type { ResolvedOptions } from '../config/resolved-options'
import { COOKIE_SHADOWS } from '../utils/dependency-options'
import {
  clearPlatformMfaTempCookie,
  clearPlatformSessionCookies,
  PLATFORM_MFA_TEMP_COOKIE_MAX_AGE_MS,
  readPlatformCookie,
  setPlatformMfaTempCookie,
  setPlatformSessionCookies
} from './platform-cookies'

function options(change: { secure?: boolean; refreshDays?: number; absoluteDays?: number } = {}) {
  return resolveOptions({
    jwt: {
      secret: 'kT3vQ8mZp1Lx9RwYb6NcHs2EdUo7GfJa5VnMiXq4tBeKy0AzWr',
      accessExpiresIn: '15m',
      refreshExpiresInDays: change.refreshDays ?? 7,
      absoluteSessionLifetimeDays: change.absoluteDays ?? 30
    },
    roles: { hierarchy: { ADMIN: [] }, platformHierarchy: { ADMIN: [] } },
    rateLimit: { clientIpSource: 'peer' },
    environment: 'development',
    secureCookies: change.secure ?? true,
    platform: {
      enabled: true,
      tokenDelivery: 'cookie',
      trustedOrigins: ['https://admin.example.com'],
      cookies: {
        accessTokenName:
          change.secure === false ? 'platform_access_token' : '__Host-platform_access_token',
        refreshTokenName: 'platform_refresh_token',
        accessCookiePath: '/',
        refreshCookiePath: '/auth/platform',
        mfaTempCookiePath: '/auth/platform/mfa'
      }
    }
  })
}

function response() {
  return { cookie: jest.fn(), clearCookie: jest.fn() }
}

const asRes = (r: ReturnType<typeof response>): Response => Object.assign(Object.create(null), r)

describe('platform cookies', () => {
  // Scenario: a session is set. Expected: two HttpOnly Strict host-only cookies, each on its own path and lifetime.
  it('sets the access and refresh cookies with the documented attributes', () => {
    const res = response()

    setPlatformSessionCookies(asRes(res), options(), 'access', 'refresh')

    expect(res.cookie).toHaveBeenNthCalledWith(1, '__Host-platform_access_token', 'access', {
      ...COOKIE_SHADOWS,
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: '/',
      maxAge: 900_000
    })
    expect(res.cookie).toHaveBeenNthCalledWith(2, 'platform_refresh_token', 'refresh', {
      ...COOKIE_SHADOWS,
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: '/auth/platform',
      maxAge: 7 * 86_400_000
    })
    expect(res.cookie).toHaveBeenCalledTimes(2)
  })

  // Scenario: Secure is off. Expected: the attribute follows it.
  it('follows secureCookies', () => {
    const res = response()

    setPlatformSessionCookies(asRes(res), options({ secure: false }), 'a', 'r')

    expect(res.cookie.mock.calls.map((c) => c[2].secure)).toEqual([false, false])
  })

  // Scenario: the absolute session lifetime is shorter than the refresh lifetime. Expected: the cap wins.
  it('caps the refresh cookie at the absolute session lifetime', () => {
    const res = response()

    setPlatformSessionCookies(asRes(res), options({ refreshDays: 7, absoluteDays: 2 }), 'a', 'r')

    expect(res.cookie.mock.calls[1]?.[2].maxAge).toBe(2 * 86_400_000)
  })

  // Scenario: the absolute session lifetime is 0, which switches the cap off. Expected: the refresh
  // cookie lives the refresh lifetime; a Max-Age of 0 would make the browser drop it at once.
  it('does not cap the refresh cookie when the absolute session lifetime is off', () => {
    const res = response()

    setPlatformSessionCookies(asRes(res), options({ refreshDays: 7, absoluteDays: 0 }), 'a', 'r')

    expect(res.cookie.mock.calls[1]?.[2].maxAge).toBe(7 * 86_400_000)
  })

  // Scenario: the MFA temp token is set. Expected: five minutes, on the challenge path.
  it('sets the MFA temp cookie for five minutes on its path', () => {
    const res = response()

    setPlatformMfaTempCookie(asRes(res), options(), 'temp')

    expect(PLATFORM_MFA_TEMP_COOKIE_MAX_AGE_MS).toBe(300_000)
    expect(res.cookie).toHaveBeenCalledWith('platform_mfa_temp_token', 'temp', {
      ...COOKIE_SHADOWS,
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: '/auth/platform/mfa',
      maxAge: 300_000
    })
  })

  // Scenario: a clear. Expected: the same name, path and attributes as the set, and no maxAge (Express adds the expiry).
  it('clears with the same name, path and attributes as the set', () => {
    const res = response()
    const set = response()
    setPlatformSessionCookies(asRes(set), options(), 'a', 'r')
    setPlatformMfaTempCookie(asRes(set), options(), 't')

    clearPlatformSessionCookies(asRes(res), options())
    clearPlatformMfaTempCookie(asRes(res), options())

    const without = (o: Record<string, unknown>) => {
      const { maxAge: _maxAge, ...rest } = o
      return rest
    }
    expect(res.clearCookie.mock.calls).toEqual(
      set.cookie.mock.calls.map((c) => [c[0], without(c[2])])
    )
  })

  // Scenario: reads. Expected: a string value, and undefined for no parser, an absent name or a non-string value.
  it.each([
    ['a string', { c: 'v' }, 'v'],
    ['an absent name', { other: 'v' }, undefined],
    ['an array value', { c: ['v'] }, undefined],
    ['no cookie bag', undefined, undefined],
    ['a null bag', null, undefined]
  ])('reads %s', (_label, cookies, expected) => {
    expect(readPlatformCookie(Object.assign(Object.create(null), { cookies }), 'c')).toBe(expected)
  })
})
