/**
 * @fileoverview The fail-closed origin check of the platform plane in cookie delivery.
 *
 * @layer Test
 */

import { HttpException } from '@nestjs/common'
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host'

import { resolveOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { PlatformOriginGuard } from './platform-origin.guard'

const ORIGIN = 'https://admin.example.com'
const SECRET = 'kT3vQ8mZp1Lx9RwYb6NcHs2EdUo7GfJa5VnMiXq4tBeKy0AzWr'

function guard(tokenDelivery: 'bearer' | 'cookie' = 'cookie'): PlatformOriginGuard {
  return new PlatformOriginGuard(
    resolveOptions({
      jwt: { secret: SECRET },
      roles: { hierarchy: { ADMIN: [] }, platformHierarchy: { ADMIN: [] } },
      rateLimit: { clientIpSource: 'peer' },
      platform: { enabled: true, tokenDelivery, trustedOrigins: [ORIGIN] },
      cookies: { trustedOrigins: [] }
    })
  )
}

function verdict(method: string, headers: Record<string, unknown>, mode?: 'bearer'): string {
  const type = headers['content-type']
  const request = {
    method,
    headers,
    is: (kind: string) => typeof type === 'string' && type.includes(kind)
  }
  const context = new ExecutionContextHost([request])
  try {
    return guard(mode).canActivate(context) ? 'allowed' : 'false'
  } catch (error) {
    if (!(error instanceof AuthException)) {
      if (!(error instanceof HttpException)) throw error
      expect(error.getStatus()).toBe(415)
      return 'unsupported-media-type'
    }
    expect(error.getStatus()).toBe(403)
    return AUTH_ERROR_CODES.UNTRUSTED_ORIGIN
  }
}

const REFUSED = AUTH_ERROR_CODES.UNTRUSTED_ORIGIN

describe('PlatformOriginGuard', () => {
  // Scenario: bearer delivery. Expected: the dashboard's origin check answers, unchanged: a
  // cross-site request is refused, a same-origin one passes, and platform.trustedOrigins is not read.
  it.each([
    [{ 'sec-fetch-site': 'cross-site', origin: 'https://evil.test' }, REFUSED],
    [{ 'sec-fetch-site': 'same-site', origin: ORIGIN }, REFUSED],
    [{ 'sec-fetch-site': 'same-origin' }, 'allowed'],
    [{}, 'allowed']
  ])('applies the dashboard check in bearer delivery to %p', (headers, expected) => {
    expect(verdict('POST', headers, 'bearer')).toBe(expected)
  })

  // Scenario: a bearer request with a body that is not JSON. Expected: allowed; only cookie delivery asks for JSON.
  it('does not ask for JSON in bearer delivery', () => {
    expect(verdict('POST', { 'content-length': '3', 'content-type': 'text/plain' }, 'bearer')).toBe(
      'allowed'
    )
  })

  // Scenario: safe methods. Expected: allowed from anywhere; they write nothing.
  it.each(['GET', 'HEAD', 'OPTIONS'])('lets %s through', (method) => {
    expect(verdict(method, { 'sec-fetch-site': 'cross-site' })).toBe('allowed')
  })

  // Scenario: Sec-Fetch-Site decides when present, even against a listed Origin.
  it.each([
    ['same-origin', 'allowed'],
    ['none', 'allowed'],
    ['cross-site', REFUSED],
    ['same-site', 'allowed'],
    ['', REFUSED]
  ])('judges Sec-Fetch-Site %p with a listed Origin as %s', (site, expected) => {
    expect(verdict('POST', { 'sec-fetch-site': site, origin: ORIGIN })).toBe(expected)
  })

  // Scenario: same-site with an Origin that is not listed, absent, 'null', or a Referer. Expected: only a listed one passes.
  it.each([
    [{ origin: 'https://sibling.example.com' }, REFUSED],
    [{ origin: 'null' }, REFUSED],
    [{}, REFUSED],
    [{ referer: `${ORIGIN}/console` }, 'allowed'],
    [{ referer: 'https://sibling.example.com/x' }, REFUSED],
    [{ origin: 'https://sibling.example.com', referer: `${ORIGIN}/console` }, REFUSED]
  ])('judges same-site with %p as %s', (headers, expected) => {
    expect(verdict('POST', { 'sec-fetch-site': 'same-site', ...headers })).toBe(expected)
  })

  // Scenario: cross-site with a listed Origin. Expected: refused; the browser says another site sent it.
  it('refuses cross-site whatever the origin and the referer say', () => {
    const headers = { 'sec-fetch-site': 'cross-site', origin: ORIGIN, referer: `${ORIGIN}/x` }

    expect(verdict('POST', headers)).toBe(REFUSED)
  })

  // Scenario: no Sec-Fetch-Site; Origin is the evidence. Expected: listed passes, unlisted and 'null' refused.
  it.each([
    [ORIGIN, 'allowed'],
    ['https://evil.test', REFUSED],
    ['null', REFUSED],
    ['https://admin.example.com.evil.test', REFUSED],
    ['http://admin.example.com', REFUSED]
  ])('judges Origin %p as %s', (origin, expected) => {
    expect(verdict('POST', { origin })).toBe(expected)
  })

  // Scenario: no Sec-Fetch-Site and no Origin; the Referer's origin is the evidence.
  it.each([
    [`${ORIGIN}/dashboard?x=1`, 'allowed'],
    ['https://evil.test/dashboard', REFUSED],
    ['not a url', REFUSED],
    ['ftp://admin.example.com/x', REFUSED]
  ])('judges Referer %p as %s', (referer, expected) => {
    expect(verdict('DELETE', { referer })).toBe(expected)
  })

  // Scenario: a present Origin is judged alone; a listed Referer does not rescue an unlisted Origin.
  it('does not let a listed Referer rescue an unlisted Origin', () => {
    expect(verdict('POST', { origin: 'https://evil.test', referer: `${ORIGIN}/x` })).toBe(REFUSED)
  })

  // Scenario: no Sec-Fetch-Site, no Origin, no Referer; and a non-string Referer. Expected: refused (fail closed).
  it.each([[{}], [{ referer: ['x'] }]])('refuses a request that cannot be placed %p', (headers) => {
    expect(verdict('POST', headers)).toBe(REFUSED)
  })

  // Scenario: a trusted write with a body. Expected: JSON passes; a form or text body is refused (415);
  // no body, or a zero length, needs no type.
  it.each([
    ['JSON', { 'content-length': '12', 'content-type': 'json' }, 'allowed'],
    [
      'a form',
      { 'content-length': '12', 'content-type': 'application/x-www-form-urlencoded' },
      'unsupported-media-type'
    ],
    ['no type', { 'content-length': '12' }, 'unsupported-media-type'],
    [
      'a chunked form',
      { 'transfer-encoding': 'chunked', 'content-type': 'text/plain' },
      'unsupported-media-type'
    ],
    ['a zero length', { 'content-length': '0', 'content-type': 'text/plain' }, 'allowed'],
    ['no body', {}, 'allowed']
  ])('judges a trusted write with %s as %s', (_label, extra, expected) => {
    expect(verdict('POST', { origin: ORIGIN, ...extra })).toBe(expected)
  })

  // Scenario: an untrusted write with a form body. Expected: the origin is judged first.
  it('judges the origin before the body type', () => {
    const headers = {
      'content-length': '5',
      'content-type': 'text/plain',
      origin: 'https://evil.test'
    }

    expect(verdict('POST', headers)).toBe(REFUSED)
  })

  // Scenario: the 415 for a trusted write whose body is not JSON. Expected: the error body names
  // auth.validation and says what is wanted, with null details.
  it('answers a non-JSON body with the documented error body', () => {
    const request = {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-length': '3', 'content-type': 'text/plain' },
      is: () => false
    }

    expect.assertions(2)
    try {
      guard().canActivate(new ExecutionContextHost([request]))
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException)
      expect(error instanceof HttpException && error.getResponse()).toEqual({
        error: {
          code: AUTH_ERROR_CODES.VALIDATION,
          message: 'A request with a body must be application/json.',
          details: null
        }
      })
    }
  })

  // Scenario: a listed plain-http origin (local work) reached by Referer, and one by a scheme that
  // is neither http nor https. Expected: the http one passes, the other is refused.
  it.each([
    ['http://localhost:3000/app', 'allowed'],
    ['ws://localhost:3000/app', REFUSED],
    ['blob:http://localhost:3000/id', REFUSED],
    ['not a url', REFUSED]
  ])('judges the Referer %s from a listed http origin as %s', (referer, expected) => {
    const request = { method: 'POST', headers: { referer }, is: () => true }
    const options = resolveOptions({
      jwt: { secret: SECRET },
      roles: { hierarchy: { ADMIN: [] }, platformHierarchy: { ADMIN: [] } },
      rateLimit: { clientIpSource: 'peer' },
      platform: {
        enabled: true,
        tokenDelivery: 'cookie',
        trustedOrigins: ['http://localhost:3000']
      }
    })

    const run = () =>
      new PlatformOriginGuard(options).canActivate(new ExecutionContextHost([request]))

    if (expected === 'allowed') expect(run()).toBe(true)
    else expect(run).toThrow(AuthException)
  })
})
