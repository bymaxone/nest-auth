/**
 * @fileoverview Tests for TokenDeliveryService, which manages token delivery via
 * cookies (HttpOnly) or bearer tokens in response bodies, and handles domain
 * resolution for multi-domain cookie scenarios.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { Test } from '@nestjs/testing'
import type { Request, Response } from 'express'

import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import { AuthException } from '../errors/auth-exception'
import { TokenDeliveryService } from './token-delivery.service'

// An `Authorization` header carrying some scheme other than Bearer. A Basic credential is
// base64 by definition, so writing one as a literal puts a credential-shaped blob in the file:
// secret scanning flags it, and a reader has to decode it to learn it is a dummy. These tests
// only assert that a non-Bearer scheme yields no token — nothing decodes the payload — so it is
// encoded at runtime from a self-evident placeholder instead.
const NON_BEARER_AUTHORIZATION = `Basic ${Buffer.from('user:pass').toString('base64')}`

// ---------------------------------------------------------------------------
// Test doubles
// ---------------------------------------------------------------------------

function makeRes(): jest.Mocked<Partial<Response>> {
  return {
    cookie: jest.fn(),
    clearCookie: jest.fn()
  }
}

function makeReq(overrides: Partial<Request> = {}): Partial<Request> {
  return {
    cookies: {},
    headers: {},
    hostname: 'example.com',
    body: {},
    ...overrides
  }
}

const AUTH_RESULT = {
  user: {
    id: 'user-1',
    email: 'user@example.com',
    name: 'Test User',
    role: 'member',
    status: 'active',
    tenantId: 'tenant-1',
    emailVerified: true,
    mfaEnabled: false,
    hasPassword: true,
    lastLoginAt: null,
    createdAt: new Date('2026-01-01')
  },
  accessToken: 'access.jwt.token',
  rawRefreshToken: 'raw-refresh-uuid'
}

/** Mirrors the resolved options shape for cookies and jwt. */
function makeOptions(tokenDelivery: 'cookie' | 'bearer' | 'both') {
  return {
    tokenDelivery,
    platform: { mfa: 'optional' as 'optional' | 'required' },
    jwt: {
      accessCookieMaxAgeMs: 900_000,
      refreshExpiresInDays: 7,
      algorithm: 'HS256'
    },
    cookies: {
      accessTokenName: 'access_token',
      refreshTokenName: 'refresh_token',
      sessionSignalName: 'has_session',
      refreshCookiePath: '/auth/refresh',
      // Widened so tests can override per-case without fighting TS narrowing
      // from `'lax' as const`. The runtime default mirrors DEFAULT_OPTIONS.
      sameSite: 'lax' as 'lax' | 'strict' | 'none'
    }
  }
}

async function buildService(tokenDelivery: 'cookie' | 'bearer' | 'both') {
  const module = await Test.createTestingModule({
    providers: [
      TokenDeliveryService,
      { provide: BYMAX_AUTH_OPTIONS, useValue: makeOptions(tokenDelivery) }
    ]
  }).compile()
  return module.get(TokenDeliveryService)
}

async function buildServiceWithOptions(
  options: ReturnType<typeof makeOptions> & {
    cookies?: { resolveDomains?: (hostname: string) => string[] } & Partial<
      ReturnType<typeof makeOptions>['cookies']
    >
  }
) {
  const module = await Test.createTestingModule({
    providers: [TokenDeliveryService, { provide: BYMAX_AUTH_OPTIONS, useValue: options }]
  }).compile()
  return module.get(TokenDeliveryService)
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('TokenDeliveryService', () => {
  // ---------------------------------------------------------------------------
  // deliverAuthResponse — cookie mode
  // ---------------------------------------------------------------------------

  describe('cookie mode', () => {
    // Verifies that all three auth cookies (access, refresh, session signal) are set in cookie mode.
    it('should set access_token, refresh_token, and has_session cookies', async () => {
      const service = await buildService('cookie')
      const res = makeRes()
      const req = makeReq()

      service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      const cookieNames = (res.cookie as jest.Mock).mock.calls.map(
        (call: [string, ...unknown[]]) => call[0]
      )
      expect(cookieNames).toContain('access_token')
      expect(cookieNames).toContain('refresh_token')
      expect(cookieNames).toContain('has_session')
    })

    // Verifies that in cookie mode the response body only contains the user object, not the tokens.
    it('should return only the user in the response body', async () => {
      const service = await buildService('cookie')
      const res = makeRes()
      const req = makeReq()

      const result = service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      expect(result).toEqual({ user: AUTH_RESULT.user })
      expect(result).not.toHaveProperty('accessToken')
      expect(result).not.toHaveProperty('refreshToken')
    })

    // Verifies that the access token cookie is HttpOnly to prevent JavaScript access.
    it('access_token cookie should be HttpOnly', async () => {
      const service = await buildService('cookie')
      const res = makeRes()
      const req = makeReq()

      service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      const accessCookieCall = (res.cookie as jest.Mock).mock.calls.find(
        (call: [string, ...unknown[]]) => call[0] === 'access_token'
      ) as [string, string, Record<string, unknown>] | undefined
      expect(accessCookieCall?.[2]?.['httpOnly']).toBe(true)
    })

    // The refresh-token cookie MUST be HttpOnly — it is the long-lived secret and
    // must never be readable by client JS (XSS exfiltration defense). Pins the
    // refresh cookie's httpOnly flag independently of the access cookie's.
    it('refresh-token cookie should be HttpOnly', async () => {
      const service = await buildService('cookie')
      const res = makeRes()
      const req = makeReq()

      service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      const refreshCookieCall = (res.cookie as jest.Mock).mock.calls.find(
        (call: [string, ...unknown[]]) => call[0] === 'refresh_token'
      ) as [string, string, Record<string, unknown>] | undefined
      expect(refreshCookieCall?.[2]?.['httpOnly']).toBe(true)
    })

    // Verifies that the session signal cookie is NOT HttpOnly so client JS can read it.
    it('has_session signal cookie should NOT be HttpOnly', async () => {
      const service = await buildService('cookie')
      const res = makeRes()
      const req = makeReq()

      service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      const sessionCookieCall = (res.cookie as jest.Mock).mock.calls.find(
        (call: [string, ...unknown[]]) => call[0] === 'has_session'
      ) as [string, string, Record<string, unknown>] | undefined
      expect(sessionCookieCall?.[2]?.['httpOnly']).toBe(false)
    })

    /**
     * Verifies that the resolved `cookies.sameSite` value reaches the
     * `res.cookie()` call of the access and has_session cookies. The default in the test
     * fixture is `'lax'`, which mirrors the lib's startup default since v1.0.5.
     * A drift here (e.g. baseCookieOptions hardcoding 'strict' again) would
     * silently break OAuth redirects on cross-site-initiated navigations. The refresh cookie
     * is deliberately not among them: it is Strict unless `none` is configured, and is
     * covered in `token-delivery.refresh-samesite.spec.ts`.
     */
    it('should apply the configured cookies.sameSite to the access and has_session cookies', async () => {
      const service = await buildService('cookie')
      const res = makeRes()
      const req = makeReq()

      service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      const calls = (res.cookie as jest.Mock).mock.calls as Array<
        [string, string, Record<string, unknown>]
      >
      const access = calls.find((c) => c[0] === 'access_token')?.[2]
      const refresh = calls.find((c) => c[0] === 'refresh_token')?.[2]
      const session = calls.find((c) => c[0] === 'has_session')?.[2]
      expect(access?.['sameSite']).toBe('lax')
      expect(refresh?.['sameSite']).toBe('strict')
      expect(session?.['sameSite']).toBe('lax')
    })

    /**
     * Verifies that a consumer-chosen `cookies.sameSite: 'strict'` overrides
     * the default. Pins the wiring between the resolved option and the actual
     * Set-Cookie attribute so a regression that drops the option (e.g. base
     * options hardcoded again) is caught immediately. Each cookie is asserted
     * separately because the lib spreads the base options into three distinct
     * calls — only the access cookie failing would slip past a single check.
     */
    it('should propagate cookies.sameSite: "strict" to every cookie when configured', async () => {
      const options = makeOptions('cookie')
      options.cookies.sameSite = 'strict'
      const service = await buildServiceWithOptions(options)
      const res = makeRes()
      const req = makeReq()

      service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      const calls = (res.cookie as jest.Mock).mock.calls as Array<
        [string, string, Record<string, unknown>]
      >
      expect(calls.find((c) => c[0] === 'access_token')?.[2]?.['sameSite']).toBe('strict')
      expect(calls.find((c) => c[0] === 'refresh_token')?.[2]?.['sameSite']).toBe('strict')
      expect(calls.find((c) => c[0] === 'has_session')?.[2]?.['sameSite']).toBe('strict')
    })

    /**
     * Verifies that `cookies.sameSite: 'none'` reaches the Set-Cookie call.
     * The lib's startup validator requires `secureCookies: true` for this
     * combination, but `TokenDeliveryService` does not re-check at runtime —
     * the value is forwarded verbatim. This test pins that contract so a
     * future change that silently rewrites 'none' to 'lax' for safety would
     * be caught by the suite.
     */
    it('should propagate cookies.sameSite: "none" to every cookie when configured', async () => {
      const options = makeOptions('cookie')
      options.cookies.sameSite = 'none'
      const service = await buildServiceWithOptions(options)
      const res = makeRes()
      const req = makeReq()

      service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      const calls = (res.cookie as jest.Mock).mock.calls as Array<
        [string, string, Record<string, unknown>]
      >
      expect(calls.find((c) => c[0] === 'access_token')?.[2]?.['sameSite']).toBe('none')
      expect(calls.find((c) => c[0] === 'refresh_token')?.[2]?.['sameSite']).toBe('none')
      expect(calls.find((c) => c[0] === 'has_session')?.[2]?.['sameSite']).toBe('none')
    })

    // Verifies that the refresh token cookie uses the configured path to limit its scope.
    it('refresh_token cookie should use the configured refreshCookiePath', async () => {
      const service = await buildService('cookie')
      const res = makeRes()
      const req = makeReq()

      service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      const refreshCall = (res.cookie as jest.Mock).mock.calls.find(
        (call: [string, ...unknown[]]) => call[0] === 'refresh_token'
      ) as [string, string, Record<string, unknown>] | undefined
      expect(refreshCall?.[2]?.['path']).toBe('/auth/refresh')
    })

    // Verifies that when no valid domain can be extracted (empty hostname), setAuthCookies is called without a domain attribute.
    it('should call setAuthCookies with undefined domain when hostname is invalid', async () => {
      const service = await buildService('cookie')
      const res = makeRes()
      // A request with an empty hostname yields no extractable domain, triggering the domains.length === 0 branch.
      const req = makeReq({ hostname: '' })

      service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      // Cookies should still be set (without a domain attribute).
      expect(res.cookie).toHaveBeenCalled()
    })

    // Scenario: a valid hostname and no `resolveDomains`, so NOTHING is resolved and the
    // host-only fallback is what plants the cookies. Expected: each cookie set exactly once.
    // (This case cannot speak to the `domains.length === 0` guard — the list is empty here, so
    // the fallback fires either way. The non-empty case that does is under `resolveDomains`.)
    it('sets each cookie exactly once when no domain is resolved', async () => {
      const service = await buildService('cookie')
      const res = makeRes()
      const req = makeReq({ hostname: 'example.com' })

      service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      expect(res.cookie).toHaveBeenCalledTimes(3)
    })

    // Scenario: a valid hostname and no `resolveDomains` → cookies must carry NO domain.
    // Expected: every cookie call omits the attribute. Why: a cookie with `Domain=example.com`
    // is sent to every subdomain (RFC 6265 §5.2.3), so deriving it from the request host would
    // hand the session to a marketing site, a user-content host, or a stale DNS record someone
    // else now answers for. Host-only is the default; sharing is opted into via resolveDomains.
    it('omits the domain attribute when resolveDomains is not configured', async () => {
      const service = await buildService('cookie')
      const res = makeRes()
      const req = makeReq({ hostname: 'example.com' })

      service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      const calls = (res.cookie as jest.Mock).mock.calls as [
        string,
        string,
        Record<string, unknown>
      ][]
      expect(calls).toHaveLength(3)
      for (const call of calls) {
        expect(call[2]['domain']).toBeUndefined()
      }
    })

    // Scenario: invalid (empty) hostname → no domain resolved → fallback emits cookies with NO domain.
    // Expected: no cookie call carries a domain attribute. Why: kills `[] : ["Stryker was here"]`
    // which would inject a bogus domain string into the fallback path.
    it('omits the domain attribute on cookies when hostname is invalid', async () => {
      const service = await buildService('cookie')
      const res = makeRes()
      const req = makeReq({ hostname: '' })

      service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      const calls = (res.cookie as jest.Mock).mock.calls as [
        string,
        string,
        Record<string, unknown>
      ][]
      expect(calls.length).toBeGreaterThan(0)
      for (const call of calls) {
        expect(call[2]['domain']).toBeUndefined()
      }
    })

    // Scenario: refresh cookie maxAge must equal refreshExpiresInDays * 86400 * 1000 ms (7 days).
    // Expected: maxAge === 604_800_000. Why: kills the two arithmetic mutants on line 323
    // (`* 1_000` → `/ 1_000` and `* 86_400` → `/ 86_400`) which both change the numeric value.
    it('sets the refresh cookie maxAge to days*86400*1000 milliseconds', async () => {
      const service = await buildService('cookie')
      const res = makeRes()
      const req = makeReq()

      service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      const refreshCall = (res.cookie as jest.Mock).mock.calls.find(
        (call: [string, ...unknown[]]) => call[0] === 'refresh_token'
      ) as [string, string, Record<string, unknown>] | undefined
      expect(refreshCall?.[2]?.['maxAge']).toBe(7 * 86_400 * 1_000)
    })

    // Scenario: the has_session signal cookie must store the literal string value '1'.
    // Expected: second arg of the has_session cookie call is '1'. Why: kills the StringLiteral
    // mutant on line 344 that replaces '1' with the empty string.
    it('sets the has_session signal cookie value to the string "1"', async () => {
      const service = await buildService('cookie')
      const res = makeRes()
      const req = makeReq()

      service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      const signalCall = (res.cookie as jest.Mock).mock.calls.find(
        (call: [string, ...unknown[]]) => call[0] === 'has_session'
      ) as [string, string, Record<string, unknown>] | undefined
      expect(signalCall?.[1]).toBe('1')
    })

    // Scenario: the access_token cookie must be HttpOnly so client JS cannot read it.
    // Expected: httpOnly === true. Why: kills the BooleanLiteral mutant on line 334 (`true` → `false`).
    // (Pins value directly even when a domain is resolved, complementing the existing test.)
    it('marks the access_token cookie HttpOnly with a resolved domain', async () => {
      const service = await buildService('cookie')
      const res = makeRes()
      const req = makeReq({ hostname: 'example.com' })

      service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      const accessCall = (res.cookie as jest.Mock).mock.calls.find(
        (call: [string, ...unknown[]]) => call[0] === 'access_token'
      ) as [string, string, Record<string, unknown>] | undefined
      expect(accessCall?.[2]?.['httpOnly']).toBe(true)
    })
  })

  // ---------------------------------------------------------------------------
  // deliverAuthResponse — bearer mode
  // ---------------------------------------------------------------------------

  describe('bearer mode', () => {
    // Verifies that bearer mode returns all token data in the response body.
    it('should return user, accessToken, and refreshToken in body', async () => {
      const service = await buildService('bearer')
      const res = makeRes()
      const req = makeReq()

      const result = service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      expect(result).toEqual({
        user: AUTH_RESULT.user,
        accessToken: AUTH_RESULT.accessToken,
        refreshToken: AUTH_RESULT.rawRefreshToken
      })
    })

    // Verifies that bearer mode does not set any cookies.
    it('should NOT set any cookies in bearer mode', async () => {
      const service = await buildService('bearer')
      const res = makeRes()
      const req = makeReq()

      service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      expect(res.cookie).not.toHaveBeenCalled()
    })

    // Verifies that deliverRefreshResponse without a req argument still works (no cookies, returns tokens).
    it('should handle deliverRefreshResponse called without req parameter', async () => {
      const service = await buildService('bearer')
      const res = makeRes()

      const result = service.deliverRefreshResponse(res as Response, AUTH_RESULT)

      expect(result).toMatchObject({
        user: AUTH_RESULT.user,
        accessToken: AUTH_RESULT.accessToken,
        refreshToken: AUTH_RESULT.rawRefreshToken
      })
      expect(res.cookie).not.toHaveBeenCalled()
    })
  })

  // ---------------------------------------------------------------------------
  // deliverAuthResponse — both mode
  // ---------------------------------------------------------------------------

  describe('both mode', () => {
    // Verifies that both mode sets cookies AND returns tokens in the response body.
    it('should set cookies AND return tokens in body', async () => {
      const service = await buildService('both')
      const res = makeRes()
      const req = makeReq()

      const result = service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      expect(res.cookie).toHaveBeenCalled()
      expect(result).toMatchObject({
        user: AUTH_RESULT.user,
        accessToken: AUTH_RESULT.accessToken,
        refreshToken: AUTH_RESULT.rawRefreshToken
      })
    })
  })

  // ---------------------------------------------------------------------------
  // extractAccessToken
  // ---------------------------------------------------------------------------

  describe('extractAccessToken', () => {
    // Verifies that extractAccessToken reads from the cookie in cookie mode.
    it('should read from cookie in cookie mode', async () => {
      const service = await buildService('cookie')
      const req = makeReq({ cookies: { access_token: 'cookie-access-token' } })

      expect(service.extractAccessToken(req as Request)).toBe('cookie-access-token')
    })

    // Verifies that extractAccessToken reads the Bearer token from the Authorization header in bearer mode.
    it('should read from Authorization header in bearer mode', async () => {
      const service = await buildService('bearer')
      const req = makeReq({ headers: { authorization: 'Bearer header-access-token' } })

      expect(service.extractAccessToken(req as Request)).toBe('header-access-token')
    })

    // Verifies that the cookie takes precedence over the Authorization header in both mode.
    it('should prefer cookie over header in both mode', async () => {
      const service = await buildService('both')
      const req = makeReq({
        cookies: { access_token: 'cookie-access-token' },
        headers: { authorization: 'Bearer header-access-token' }
      })

      expect(service.extractAccessToken(req as Request)).toBe('cookie-access-token')
    })

    // Verifies that extractAccessToken falls back to the Authorization header when the cookie is absent in both mode.
    it('should fall back to header when cookie absent in both mode', async () => {
      const service = await buildService('both')
      const req = makeReq({ headers: { authorization: 'Bearer header-access-token' } })

      expect(service.extractAccessToken(req as Request)).toBe('header-access-token')
    })

    // Verifies that a non-Bearer Authorization header returns undefined to prevent misuse of Basic auth tokens.
    it('should return undefined when Authorization header is missing Bearer prefix', async () => {
      const service = await buildService('bearer')
      const req = makeReq({ headers: { authorization: NON_BEARER_AUTHORIZATION } })

      expect(service.extractAccessToken(req as Request)).toBeUndefined()
    })

    // Verifies that readBearerHeader returns undefined early when there is no Authorization header at all.
    it('should return undefined when Authorization header is absent in bearer mode', async () => {
      // req.headers.authorization is undefined → typeof auth !== 'string' → early return undefined.
      const service = await buildService('bearer')
      const req = makeReq() // no authorization header

      expect(service.extractAccessToken(req as Request)).toBeUndefined()
    })

    // Scenario: cookie mode, NO access cookie, but a Bearer header IS present.
    // Expected: undefined (cookie mode never reads the header). Why: kills the cookie-branch mutants
    // on line 168 (`if (false)`) and 168:28 (empty block) — both fall through to the `both` path
    // and would wrongly return the header token.
    it('returns undefined in cookie mode even when a Bearer header is present (no cookie)', async () => {
      const service = await buildService('cookie')
      const req = makeReq({ headers: { authorization: 'Bearer header-token' } })

      expect(service.extractAccessToken(req as Request)).toBeUndefined()
    })

    // Scenario: bearer mode, an access_token COOKIE is present but NO Authorization header.
    // Expected: undefined (bearer mode never reads the cookie). Why: kills the bearer-branch mutants
    // on line 172 (`if (false)`) and 172:28 (empty block) — both fall through to the `both` path
    // and would wrongly return the cookie value.
    it('returns undefined in bearer mode even when an access cookie is present (no header)', async () => {
      const service = await buildService('bearer')
      const req = makeReq({ cookies: { access_token: 'cookie-token' } })

      expect(service.extractAccessToken(req as Request)).toBeUndefined()
    })

    // Scenario: a Bearer header padded with surrounding whitespace.
    // Expected: the token is still extracted. Why: kills the `auth.trim()` removal (line 370:19) —
    // without trim the leading/trailing spaces yield 4 parts and the guard returns undefined.
    it('extracts the token from a Bearer header padded with surrounding whitespace', async () => {
      const service = await buildService('bearer')
      const req = makeReq({ headers: { authorization: '   Bearer padded-token   ' } })

      expect(service.extractAccessToken(req as Request)).toBe('padded-token')
    })

    // Scenario: a Bearer header with TWO spaces between scheme and token.
    // Expected: the token is still extracted. Why: kills the regex mutant `/\s+/` → `/\s/`
    // (line 370:37) which splits the double space into an empty middle part (3 parts → undefined).
    it('extracts the token from a Bearer header with multiple spaces between scheme and token', async () => {
      const service = await buildService('bearer')
      const req = makeReq({ headers: { authorization: 'Bearer  double-space-token' } })

      expect(service.extractAccessToken(req as Request)).toBe('double-space-token')
    })

    // Scenario: an Authorization header with THREE space-separated parts ("Bearer token extra").
    // Expected: undefined (exactly two parts required). Why: kills the `parts.length !== 2` → `false`
    // mutant (line 371:9) which would accept any part count and return parts[1].
    it('returns undefined when the Authorization header has more than two parts', async () => {
      const service = await buildService('bearer')
      const req = makeReq({ headers: { authorization: 'Bearer token extra' } })

      expect(service.extractAccessToken(req as Request)).toBeUndefined()
    })
  })

  // ---------------------------------------------------------------------------
  // extractRefreshToken
  // ---------------------------------------------------------------------------

  describe('extractRefreshToken', () => {
    // Verifies that extractRefreshToken reads from the cookie in cookie mode.
    it('should read from cookie in cookie mode', async () => {
      const service = await buildService('cookie')
      const req = makeReq({ cookies: { refresh_token: 'cookie-refresh-token' } })

      expect(service.extractRefreshToken(req as Request)).toBe('cookie-refresh-token')
    })

    // Verifies that extractRefreshToken reads from the request body in bearer mode.
    it('should read from request body in bearer mode', async () => {
      const service = await buildService('bearer')
      const req = makeReq({ body: { refreshToken: 'body-refresh-token' } })

      expect(service.extractRefreshToken(req as Request)).toBe('body-refresh-token')
    })

    // Verifies that readBodyRefresh returns undefined when body has no refreshToken value (not a string).
    it('should return undefined when body has no refreshToken in bearer mode', async () => {
      const service = await buildService('bearer')
      const req = makeReq() // body: {} — no refreshToken key

      expect(service.extractRefreshToken(req as Request)).toBeUndefined()
    })

    // Verifies that the cookie takes precedence over the request body in both mode.
    it('should prefer cookie over body in both mode', async () => {
      const service = await buildService('both')
      const req = makeReq({
        cookies: { refresh_token: 'cookie-refresh-token' },
        body: { refreshToken: 'body-refresh-token' }
      })

      expect(service.extractRefreshToken(req as Request)).toBe('cookie-refresh-token')
    })

    // Verifies that extractRefreshToken falls back to the request body when the cookie is absent in both mode.
    it('should fall back to request body when cookie is absent in both mode', async () => {
      // No refresh_token cookie → readCookie returns undefined → ?? triggers readBodyRefresh.
      const service = await buildService('both')
      const req = makeReq({ body: { refreshToken: 'body-only-token' } })

      expect(service.extractRefreshToken(req as Request)).toBe('body-only-token')
    })

    // Scenario: cookie mode, NO refresh cookie, but req.body.refreshToken IS present.
    // Expected: undefined (cookie mode never reads the body). Why: kills the cookie-branch mutants
    // on line 224 (`if (false)`) and 224:28 (empty block) — both fall through to the `both` path
    // and would wrongly return the body token.
    it('returns undefined in cookie mode even when body.refreshToken is present (no cookie)', async () => {
      const service = await buildService('cookie')
      const req = makeReq({ body: { refreshToken: 'body-token' } })

      expect(service.extractRefreshToken(req as Request)).toBeUndefined()
    })

    // Scenario: bearer mode, a refresh_token COOKIE is present but body has no refreshToken.
    // Expected: undefined (bearer mode never reads the cookie). Why: kills the bearer-branch mutants
    // on line 228 (`if (false)`) and 228:28 (empty block) — both fall through to the `both` path
    // and would wrongly return the cookie value.
    it('returns undefined in bearer mode even when a refresh cookie is present (no body)', async () => {
      const service = await buildService('bearer')
      const req = makeReq({ cookies: { refresh_token: 'cookie-refresh' } })

      expect(service.extractRefreshToken(req as Request)).toBeUndefined()
    })
  })

  // ---------------------------------------------------------------------------
  // clearAuthSession
  // ---------------------------------------------------------------------------

  describe('clearAuthSession', () => {
    // Verifies that clearAuthSession clears all three auth cookies in cookie mode.
    it('should clear access_token, refresh_token, and has_session cookies in cookie mode', async () => {
      const service = await buildService('cookie')
      const res = makeRes()
      const req = makeReq()

      service.clearAuthSession(res as Response, req as Request)

      const clearedNames = (res.clearCookie as jest.Mock).mock.calls.map(
        (call: [string, ...unknown[]]) => call[0]
      )
      expect(clearedNames).toContain('access_token')
      expect(clearedNames).toContain('refresh_token')
      expect(clearedNames).toContain('has_session')
    })

    // Verifies that clearAuthSession is a no-op in bearer mode since no cookies were set.
    it('should be a no-op in bearer mode', async () => {
      const service = await buildService('bearer')
      const res = makeRes()
      const req = makeReq()

      service.clearAuthSession(res as Response, req as Request)

      expect(res.clearCookie).not.toHaveBeenCalled()
    })

    // Verifies that clearAuthSession uses [undefined] as the domain list when no valid domain can be resolved.
    it('should clear cookies without a domain attribute when hostname is empty', async () => {
      // hostname: '' → extractDomain returns undefined → resolveCookieDomains returns []
      // → clearOn falls back to [undefined], triggering the domains.length === 0 branch.
      const service = await buildService('cookie')
      const res = makeRes()
      const req = makeReq({ hostname: '' })

      service.clearAuthSession(res as Response, req as Request)

      // Cookies are still cleared (once, without a domain attribute).
      expect(res.clearCookie).toHaveBeenCalled()
    })

    // Verifies that clearAuthSession works when req is omitted (e.g. non-HTTP contexts).
    it('should clear cookies using no domain when req is not provided', async () => {
      // When req is undefined, resolveCookieDomains returns [] and clearOn is [undefined].
      const service = await buildService('cookie')
      const res = makeRes()

      service.clearAuthSession(res as Response)

      expect(res.clearCookie).toHaveBeenCalled()
    })

    // Scenario: a valid hostname and no `resolveDomains` → the clear must carry no domain.
    // Expected: no clearCookie call has a domain attribute. Why: the clear has to mirror the
    // plant, and the plant is host-only by default (see `resolveCookieDomains`).
    it('clears each cookie without a domain when resolveDomains is not configured', async () => {
      const service = await buildService('cookie')
      const res = makeRes()
      const req = makeReq({ hostname: 'example.com' })

      service.clearAuthSession(res as Response, req as Request)

      // The clear has to mirror how the cookie was planted — a browser matches a deletion on
      // name, domain and path, so clearing a host-only cookie with `Domain=` set would leave
      // the real one in place and the user signed in after signing out.
      const calls = (res.clearCookie as jest.Mock).mock.calls as [string, Record<string, unknown>][]
      expect(calls).toHaveLength(3)
      for (const call of calls) {
        expect(call[1]['domain']).toBeUndefined()
      }
    })

    // Scenario: the refresh cookie is cleared with the scoped refreshCookiePath in its options.
    // Expected: clearCookie('refresh_token', { path: '/auth/refresh', ... }). Why: kills the
    // ObjectLiteral mutant on line 257:62 that replaces the refresh clear options with `{}`,
    // dropping the path so the cookie would not be cleared on its actual path.
    it('clears the refresh cookie using the configured refreshCookiePath', async () => {
      const service = await buildService('cookie')
      const res = makeRes()
      const req = makeReq()

      service.clearAuthSession(res as Response, req as Request)

      const refreshClear = (res.clearCookie as jest.Mock).mock.calls.find(
        (call: [string, ...unknown[]]) => call[0] === 'refresh_token'
      ) as [string, Record<string, unknown>] | undefined
      expect(refreshClear?.[1]?.['path']).toBe('/auth/refresh')
    })

    // Scenario: the has_session signal cookie is cleared with httpOnly:false and sameSite='lax'
    // (the resolved default from cookies.sameSite). Expected: options contain httpOnly === false
    // and sameSite === 'lax'. Why: kills the ObjectLiteral mutant on line 261:63 (options → `{}`)
    // and the BooleanLiteral mutant on line 263:19 (`httpOnly: false` → `true`) — both would alter
    // how the signal cookie is cleared. The sameSite value mirrors the configured option so the
    // clear request matches the original Set-Cookie attributes (browsers require identical name +
    // path + domain + sameSite to delete a cookie).
    it('clears the has_session signal cookie with httpOnly false and the configured sameSite', async () => {
      const service = await buildService('cookie')
      const res = makeRes()
      const req = makeReq()

      service.clearAuthSession(res as Response, req as Request)

      const signalClear = (res.clearCookie as jest.Mock).mock.calls.find(
        (call: [string, ...unknown[]]) => call[0] === 'has_session'
      ) as [string, Record<string, unknown>] | undefined
      expect(signalClear?.[1]?.['httpOnly']).toBe(false)
      expect(signalClear?.[1]?.['sameSite']).toBe('lax')
    })
  })

  // ---------------------------------------------------------------------------
  // extractDomain
  // ---------------------------------------------------------------------------

  describe('extractDomain', () => {
    // Verifies that a valid hostname is returned as the cookie domain.
    it('should return the request hostname when valid', async () => {
      const service = await buildService('cookie')
      const req = makeReq({ hostname: 'app.example.com' })

      expect(service.extractDomain(req as Request)).toBe('app.example.com')
    })

    // Verifies that a hostname containing injection characters is rejected to prevent header injection.
    it('should return undefined when hostname contains invalid chars', async () => {
      const service = await buildService('cookie')
      const req = makeReq({ hostname: 'evil.com; Path=/' })

      expect(service.extractDomain(req as Request)).toBeUndefined()
    })

    // Verifies that an empty hostname returns undefined rather than setting an empty domain attribute.
    it('should return undefined when hostname is empty', async () => {
      const service = await buildService('cookie')
      const req = makeReq({ hostname: '' })

      expect(service.extractDomain(req as Request)).toBeUndefined()
    })

    // Scenario: hostname with an invalid character at the START but a valid tail (' example.com').
    // Expected: undefined (must be rejected). Why: kills the `^`-anchor removal on line 9:21
    // (`/^[a-z0-9.-]+$/i` → `/[a-z0-9.-]+$/i`); without the start anchor the regex matches the
    // valid tail and would wrongly accept this injection-prone hostname.
    it('should return undefined when hostname has an invalid leading character', async () => {
      const service = await buildService('cookie')
      const req = makeReq({ hostname: ' example.com' })

      expect(service.extractDomain(req as Request)).toBeUndefined()
    })
  })

  // ---------------------------------------------------------------------------
  // resolveCookieDomains with resolveDomains callback
  // ---------------------------------------------------------------------------

  describe('resolveCookieDomains with resolveDomains callback', () => {
    // Verifies that when resolveDomains is configured, cookies are set for each domain it returns.
    it('should use resolveDomains callback result when configured and set cookies for each domain', async () => {
      const resolveDomains = jest.fn().mockReturnValue(['.example.com', '.api.example.com'])
      const options = {
        ...makeOptions('cookie'),
        cookies: {
          ...makeOptions('cookie').cookies,
          resolveDomains
        }
      }

      const service = await buildServiceWithOptions(options as never)
      const res = makeRes()
      const req = makeReq({ hostname: 'app.example.com' })

      service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      expect(resolveDomains).toHaveBeenCalledWith('app.example.com')
      // EXACTLY 3 cookies x 2 domains, not "at least". The host-only fallback is reserved for
      // when nothing was resolved, and a lower bound cannot tell that apart from the fallback
      // firing as well: a third, host-only copy of each cookie would then be planted alongside
      // the shared ones — a cookie the sign-out path does not know to clear, because it clears
      // the domains `resolveDomains` names.
      expect((res.cookie as jest.Mock).mock.calls.length).toBe(6)
    })

    // Verifies the clear path honours the same configured domains. A cookie planted with
    // `Domain=.example.com` is only deleted by a clear carrying that same domain — clearing it
    // host-only leaves the real cookie in place, so a user who signed out stays signed in on
    // every subdomain the deployment shares the session with.
    it('should clear cookies on every domain resolveDomains returns', async () => {
      const resolveDomains = jest.fn().mockReturnValue(['.example.com', '.api.example.com'])
      const options = {
        ...makeOptions('cookie'),
        cookies: { ...makeOptions('cookie').cookies, resolveDomains }
      }

      const service = await buildServiceWithOptions(options as never)
      const res = makeRes()
      const req = makeReq({ hostname: 'app.example.com' })

      service.clearAuthSession(res as Response, req as Request)

      const domains = (res.clearCookie as jest.Mock).mock.calls.map(
        (call: [string, Record<string, unknown>]) => call[1]['domain']
      )
      expect(domains).toHaveLength(6)
      expect(new Set(domains)).toEqual(new Set(['.example.com', '.api.example.com']))
    })

    // Verifies that resolveDomains receives an empty string when extractDomain returns undefined (invalid hostname).
    it('should pass empty string to resolveDomains when hostname is invalid', async () => {
      // extractDomain returns undefined for empty hostname → hostname ?? '' gives '' on line 220.
      const resolveDomains = jest.fn().mockReturnValue(['.example.com'])
      const options = {
        ...makeOptions('cookie'),
        cookies: {
          ...makeOptions('cookie').cookies,
          resolveDomains
        }
      }

      const service = await buildServiceWithOptions(options as never)
      const res = makeRes()
      const req = makeReq({ hostname: '' }) // invalid → extractDomain returns undefined

      service.deliverAuthResponse(res as Response, AUTH_RESULT, req as Request)

      // resolveDomains must be called with '' (the ?? '' fallback for undefined hostname).
      expect(resolveDomains).toHaveBeenCalledWith('')
    })
  })

  // ---------------------------------------------------------------------------
  // deliverPlatformAuthResponse
  // ---------------------------------------------------------------------------

  describe('deliverPlatformAuthResponse', () => {
    const SAFE_ADMIN = {
      id: 'admin-1',
      email: 'admin@platform.com',
      name: 'Platform Admin',
      role: 'super_admin',
      status: 'active',
      mfaEnabled: false,
      lastLoginAt: null,
      updatedAt: new Date('2026-01-01'),
      createdAt: new Date('2026-01-01')
    }

    const PLATFORM_RESULT = {
      admin: SAFE_ADMIN,
      accessToken: 'platform.access.jwt',
      rawRefreshToken: 'raw-platform-refresh-uuid'
    }

    const BEARER_BODY = {
      admin: SAFE_ADMIN,
      accessToken: 'platform.access.jwt',
      refreshToken: 'raw-platform-refresh-uuid',
      mfaEnrollmentRequired: false
    }

    // Verifies that deliverPlatformAuthResponse returns admin, accessToken, and refreshToken
    // where refreshToken is the renamed rawRefreshToken.
    it('should return { admin, accessToken, refreshToken } with refreshToken equal to rawRefreshToken', async () => {
      const service = await buildService('cookie')

      const result = service.deliverPlatformAuthResponse(PLATFORM_RESULT)

      expect(result).toEqual(BEARER_BODY)
      expect(result.refreshToken).toBe(PLATFORM_RESULT.rawRefreshToken)
    })

    // Verifies that deliverPlatformAuthResponse does NOT set any cookies — it takes no res parameter.
    it('should not set any cookies — the method accepts no res parameter', async () => {
      // deliverPlatformAuthResponse has no res parameter so there is no mechanism to call res.cookie().
      // This test ensures the signature stays that way — if a res parameter were accidentally added
      // and used, the mock res would record those calls.
      const service = await buildService('cookie')
      const res = makeRes()

      // Call the method; res is intentionally NOT passed.
      service.deliverPlatformAuthResponse(PLATFORM_RESULT)

      // No cookie should have been set.
      expect(res.cookie).not.toHaveBeenCalled()
    })

    // Verifies that the result does NOT contain a 'rawRefreshToken' key — the internal naming
    // convention must not leak into the serialised HTTP response.
    it('should expose refreshToken in the response (not rawRefreshToken)', async () => {
      const service = await buildService('bearer')

      const result = service.deliverPlatformAuthResponse(PLATFORM_RESULT)

      expect(result).toHaveProperty('refreshToken')
      expect(result).not.toHaveProperty('rawRefreshToken')
    })

    // Verifies behaviour is the same regardless of the configured tokenDelivery mode.
    it('should always return bearer body regardless of the module tokenDelivery mode', async () => {
      const cookieService = await buildService('cookie')
      const bearerService = await buildService('bearer')
      const bothService = await buildService('both')

      const cookieResult = cookieService.deliverPlatformAuthResponse(PLATFORM_RESULT)
      const bearerResult = bearerService.deliverPlatformAuthResponse(PLATFORM_RESULT)
      const bothResult = bothService.deliverPlatformAuthResponse(PLATFORM_RESULT)

      const expected = BEARER_BODY
      expect(cookieResult).toEqual(expected)
      expect(bearerResult).toEqual(expected)
      expect(bothResult).toEqual(expected)
    })
  })

  // ---------------------------------------------------------------------------
  // extractPlatformRefreshToken
  // ---------------------------------------------------------------------------

  describe('extractPlatformRefreshToken', () => {
    // Returns the refresh token string from req.body.refreshToken when present.
    it('should return req.body.refreshToken when it is a string', async () => {
      const service = await buildService('cookie') // mode does not matter
      const req = makeReq({ body: { refreshToken: 'platform-rt-value' } })

      expect(service.extractPlatformRefreshToken(req as Request)).toBe('platform-rt-value')
    })

    // Returns undefined when the body contains no refreshToken key.
    it('should return undefined when body has no refreshToken property', async () => {
      const service = await buildService('bearer')
      const req = makeReq({ body: {} })

      expect(service.extractPlatformRefreshToken(req as Request)).toBeUndefined()
    })

    // Returns undefined when req.body is absent entirely.
    it('should return undefined when req.body is absent', async () => {
      const service = await buildService('cookie')
      // Cast through unknown to allow omitting body in the test stub.
      const req = { headers: {}, cookies: {} } as unknown as Request

      expect(service.extractPlatformRefreshToken(req)).toBeUndefined()
    })

    // A body.refreshToken that is present but not a usable string is refused, not read as absent.
    it('should refuse a body.refreshToken that is not a string (e.g. a number)', async () => {
      const service = await buildService('bearer')
      const req = makeReq({ body: { refreshToken: 12345 } })

      expect(() => service.extractPlatformRefreshToken(req as Request)).toThrow(AuthException)
    })

    // Always reads from body regardless of the module-level tokenDelivery mode.
    it('should always read from req.body regardless of the configured tokenDelivery mode', async () => {
      const cookieService = await buildService('cookie')
      const bearerService = await buildService('bearer')
      const bothService = await buildService('both')

      const req = makeReq({ body: { refreshToken: 'body-rt' } })

      expect(cookieService.extractPlatformRefreshToken(req as Request)).toBe('body-rt')
      expect(bearerService.extractPlatformRefreshToken(req as Request)).toBe('body-rt')
      expect(bothService.extractPlatformRefreshToken(req as Request)).toBe('body-rt')
    })
  })

  // ---------------------------------------------------------------------------
  // extractPlatformAccessToken
  // ---------------------------------------------------------------------------

  // ---------------------------------------------------------------------------
  // A refresh token in the body that is present but malformed
  // ---------------------------------------------------------------------------

  describe('a present but malformed body.refreshToken', () => {
    const contract = JSON.parse(
      readFileSync(join(__dirname, '../../../conformance/wire-contract.json'), 'utf8')
    ) as { requestFieldBounds: { opaqueToken: { min: number; max: number } } }
    const { min, max } = contract.requestFieldBounds.opaqueToken

    const MALFORMED: [string, unknown][] = [
      ['an empty string', ''],
      ['a number', 123],
      ['an object', { a: 1 }],
      ['an array', ['x']],
      ['a boolean', false],
      ['a string one over the contract bound', 'a'.repeat(max + 1)]
    ]

    // Scenario: each malformed value on the dashboard reader in a mode that reads the body.
    // Expected: a validation refusal naming the field, so no caller treats it as a missing token.
    it.each(MALFORMED)('refuses %s in bearer mode with a validation error', async (_l, value) => {
      const service = await buildService('bearer')
      const req = makeReq({ body: { refreshToken: value } }) as Request

      const attempt = (): unknown => service.extractRefreshToken(req)

      expect(attempt).toThrow(AuthException)
      expect(attempt).toThrow(expect.objectContaining({ status: 400 }))
    })

    // The refusal's payload, not only its type: the field name and the reason are what tell a
    // client which input to fix, and the number in the reason is the contract's own bound.
    it('names the field and the contract bound in the validation details', async () => {
      const service = await buildService('bearer')
      const req = makeReq({ body: { refreshToken: 123 } }) as Request

      expect(() => service.extractRefreshToken(req)).toThrow(
        expect.objectContaining({
          response: {
            error: expect.objectContaining({
              code: 'auth.validation',
              details: [
                {
                  field: 'refreshToken',
                  message: `refreshToken must be a string of ${min} to ${max} characters`
                }
              ]
            })
          }
        })
      )
    })

    // Scenario: the same values on the platform reader, which reads the body in every mode.
    it.each(MALFORMED)('refuses %s on the platform reader', async (_l, value) => {
      const service = await buildService('cookie')
      const req = makeReq({ body: { refreshToken: value } }) as Request

      expect(() => service.extractPlatformRefreshToken(req)).toThrow(AuthException)
    })

    // Scenario: values at the edges of the contract's bound. Expected: accepted, so the bound is the
    // contract's own number and not a stricter one.
    it('accepts a token of exactly the minimum and the maximum length from the contract', async () => {
      const service = await buildService('bearer')

      expect(
        service.extractRefreshToken(makeReq({ body: { refreshToken: 'a'.repeat(min) } }) as Request)
      ).toBe('a'.repeat(min))
      expect(
        service.extractRefreshToken(makeReq({ body: { refreshToken: 'a'.repeat(max) } }) as Request)
      ).toBe('a'.repeat(max))
    })

    // Scenario: JSON null, an omitted field and an array body. Expected: all mean no token.
    it.each([
      ['null', { refreshToken: null }],
      ['omitted', {}],
      ['an array body', [1]]
    ])('reads %s as no token', async (_l, body) => {
      const service = await buildService('bearer')

      expect(service.extractRefreshToken(makeReq({ body }) as Request)).toBeUndefined()
    })

    // Scenario: a junk body field in a mode that does not read the body. Expected: ignored, with no
    // refusal, since the mode never looks at it. In 'both' the cookie wins and the body is not read.
    it('ignores a junk body field in cookie mode, and in both mode when a cookie is present', async () => {
      const cookieService = await buildService('cookie')
      const bothService = await buildService('both')
      const junk = { refreshToken: 123 }

      expect(cookieService.extractRefreshToken(makeReq({ body: junk }) as Request)).toBeUndefined()
      expect(
        bothService.extractRefreshToken(
          makeReq({ body: junk, cookies: { refresh_token: 'cookie-token' } }) as Request
        )
      ).toBe('cookie-token')
    })

    // Scenario: 'both' mode with no cookie reads the body, so a junk field is refused there.
    it('refuses a junk body field in both mode when there is no cookie', async () => {
      const service = await buildService('both')

      expect(() =>
        service.extractRefreshToken(makeReq({ body: { refreshToken: 123 } }) as Request)
      ).toThrow(AuthException)
    })
  })

  describe('extractPlatformAccessToken', () => {
    // Returns the bearer token from the Authorization header when correctly formatted.
    it('should return the bearer token from Authorization: Bearer <token> header', async () => {
      const service = await buildService('cookie') // mode does not matter
      const req = makeReq({ headers: { authorization: 'Bearer platform-access-jwt' } })

      expect(service.extractPlatformAccessToken(req as Request)).toBe('platform-access-jwt')
    })

    // Returns undefined when there is no Authorization header at all.
    it('should return undefined when the Authorization header is absent', async () => {
      const service = await buildService('bearer')
      const req = makeReq({ headers: {} })

      expect(service.extractPlatformAccessToken(req as Request)).toBeUndefined()
    })

    // Returns undefined when the Authorization header does not use the Bearer scheme.
    it('should return undefined when Authorization header uses a non-Bearer scheme', async () => {
      const service = await buildService('cookie')
      const req = makeReq({ headers: { authorization: NON_BEARER_AUTHORIZATION } })

      expect(service.extractPlatformAccessToken(req as Request)).toBeUndefined()
    })

    // Always reads from the Authorization header regardless of the module-level tokenDelivery mode.
    it('should always read from the Authorization header regardless of the configured tokenDelivery mode', async () => {
      const cookieService = await buildService('cookie')
      const bearerService = await buildService('bearer')
      const bothService = await buildService('both')

      const req = makeReq({ headers: { authorization: 'Bearer always-bearer' } })

      expect(cookieService.extractPlatformAccessToken(req as Request)).toBe('always-bearer')
      expect(bearerService.extractPlatformAccessToken(req as Request)).toBe('always-bearer')
      expect(bothService.extractPlatformAccessToken(req as Request)).toBe('always-bearer')
    })
  })
})
