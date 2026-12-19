/**
 * @fileoverview The identity class over fakes of the three services it reads: which credential names
 * the caller, what is refused, and what the host's limiter is left to count by.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { ApiKeyIdentity } from '../services/api-key-verifier.service'
import {
  AUTH_RATE_LIMIT_API_KEY_TENANT,
  AUTH_RATE_LIMIT_PLATFORM_TENANT,
  AuthRateLimitIdentity
} from './auth-rate-limit-identity'
import type { AuthRateLimitPlane } from './auth-rate-limit-identity'

const UUID = '0b8f3c1e-5d2a-4c7e-9a14-6f3e8d2b7a90'

interface Fakes {
  identity: AuthRateLimitIdentity
  identityOf: jest.Mock
  verifyAccessToken: jest.Mock
  extractAccessToken: jest.Mock
  extractPlatformAccessToken: jest.Mock
}

/** Builds the identity over fakes of the three services it reads. */
function build(
  opts: {
    planes?: readonly AuthRateLimitPlane[]
    apiKeys?: boolean
    inspected?: ApiKeyIdentity | null
    noVerifier?: boolean
  } = {}
): Fakes {
  const identityOf = jest.fn(async () => (opts.inspected === undefined ? null : opts.inspected))
  const verifyAccessToken = jest.fn(async () => {
    throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
  })
  const extractAccessToken = jest.fn((): string | undefined => undefined)
  const extractPlatformAccessToken = jest.fn((): string | undefined => undefined)
  const identity = new AuthRateLimitIdentity(
    { apiKeys: { enabled: opts.apiKeys !== false, header: 'x-api-key' } } as never,
    { extractAccessToken, extractPlatformAccessToken } as never,
    { verifyAccessToken } as never,
    opts.apiKeys === false || opts.noVerifier === true ? undefined : ({ identityOf } as never),
    opts.planes
  )
  return { identity, identityOf, verifyAccessToken, extractAccessToken, extractPlatformAccessToken }
}

const withKey = (): { headers: Record<string, string> } => ({ headers: { 'x-api-key': 'k' } })

describe('AuthRateLimitIdentity', () => {
  let warn: jest.SpyInstance
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-18T10:00:00Z') })
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })
  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  describe('the service key plane', () => {
    it('names a tenant-owned key by its tenant and id', async () => {
      const { identity } = build({ inspected: { tenantId: 'acme', keyId: UUID } })
      await expect(identity.identify(withKey())).resolves.toEqual({
        tenantId: 'acme',
        subjectId: UUID
      })
    })

    it('names an installation-level key under the reserved tenant', async () => {
      const { identity } = build({ inspected: { tenantId: null, keyId: UUID } })
      await expect(identity.identify(withKey())).resolves.toEqual({
        tenantId: AUTH_RATE_LIMIT_API_KEY_TENANT,
        subjectId: UUID
      })
      expect(AUTH_RATE_LIMIT_API_KEY_TENANT).toBe('~apikey')
    })

    it('names nobody for a key that does not authenticate, so the address bucket applies', async () => {
      const { identity, verifyAccessToken } = build({ inspected: null })
      await expect(identity.identify(withKey())).resolves.toBeUndefined()
      expect(verifyAccessToken).not.toHaveBeenCalled()
    })

    it('leaves a run of wrong secrets with no subject, so a limiter keyed by address counts every one', async () => {
      const { identity } = build({ inspected: null })
      const counted = new Map<string, number>()
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const subject = await identity.identify({
          ip: '203.0.113.9',
          headers: { 'x-api-key': `wrong-${attempt}` }
        })
        const bucket =
          subject === undefined ? 'ip:203.0.113.9' : `${subject.tenantId}:${subject.subjectId}`
        counted.set(bucket, (counted.get(bucket) ?? 0) + 1)
      }
      expect([...counted.entries()]).toEqual([['ip:203.0.113.9', 6]])
    })

    it('does not read a key header when the plane is off', async () => {
      const { identity, identityOf } = build({
        planes: ['dashboard'],
        inspected: { tenantId: 'acme', keyId: UUID }
      })
      await expect(identity.identify(withKey())).resolves.toBeUndefined()
      expect(identityOf).not.toHaveBeenCalled()
    })

    it('names nobody and logs nothing when no key verifier is provided', async () => {
      const { identity } = build({ noVerifier: true })
      await expect(identity.identify(withKey())).resolves.toBeUndefined()
      expect(warn).not.toHaveBeenCalled()
    })

    it('does not read a key header when service keys are off', async () => {
      const { identity } = build({ apiKeys: false })
      await expect(identity.identify(withKey())).resolves.toBeUndefined()
    })
  })

  describe('the token planes', () => {
    it('names a dashboard caller by tenant and sub, verifying without the MFA and status checks', async () => {
      const f = build()
      f.extractAccessToken.mockReturnValue('tok')
      f.verifyAccessToken.mockResolvedValueOnce({
        plane: 'dashboard',
        payload: { sub: 'u1', tenantId: 'acme' }
      })
      const request = { headers: {} }
      await expect(f.identity.identify(request)).resolves.toEqual({
        tenantId: 'acme',
        subjectId: 'u1'
      })
      expect(f.verifyAccessToken).toHaveBeenCalledWith('tok', {
        plane: 'dashboard',
        requireMfa: false,
        checkStatus: false,
        request: { headers: {} }
      })
    })

    it('names a platform caller under the reserved platform tenant', async () => {
      const f = build()
      f.extractPlatformAccessToken.mockReturnValue('ptok')
      f.verifyAccessToken.mockResolvedValueOnce({ plane: 'platform', payload: { sub: 'op1' } })
      await expect(f.identity.identify({ headers: {} })).resolves.toEqual({
        tenantId: AUTH_RATE_LIMIT_PLATFORM_TENANT,
        subjectId: 'op1'
      })
      expect(AUTH_RATE_LIMIT_PLATFORM_TENANT).toBe('~platform')
      expect(f.verifyAccessToken).toHaveBeenCalledWith('ptok', {
        plane: 'platform',
        requireMfa: false,
        checkStatus: false
      })
    })

    it('reads the credential through the same extractors the guards call', async () => {
      const f = build()
      const request = { headers: {} }
      await f.identity.identify(request)
      expect(f.extractAccessToken).toHaveBeenCalledWith(request)
      expect(f.extractPlatformAccessToken).toHaveBeenCalledWith(request)
    })

    it('names nobody when the token is refused', async () => {
      const f = build()
      f.extractAccessToken.mockReturnValue('tok')
      await expect(f.identity.identify({ headers: {} })).resolves.toBeUndefined()
      expect(warn).not.toHaveBeenCalled()
    })
  })

  describe('a tenant that starts with the reserved character', () => {
    it.each([['a key', { tenantId: '~acme', keyId: UUID }]])(
      'names nobody for %s and logs it',
      async (_name, inspected) => {
        const { identity } = build({ inspected })
        await expect(identity.identify(withKey())).resolves.toBeUndefined()
        expect(warn).toHaveBeenCalledTimes(1)
        expect(warn.mock.calls[0]?.[0]).toMatchObject({
          event: 'AUTH_RATE_LIMIT_IDENTITY_UNAVAILABLE',
          reason: 'reserved_tenant'
        })
      }
    )

    it('names nobody for a dashboard token of such a tenant', async () => {
      const f = build()
      f.extractAccessToken.mockReturnValue('tok')
      f.verifyAccessToken.mockResolvedValueOnce({
        plane: 'dashboard',
        payload: { sub: 'u1', tenantId: '~platform' }
      })
      await expect(f.identity.identify({ headers: {} })).resolves.toBeUndefined()
    })
  })

  describe('a request that carries a key header and a dashboard token', () => {
    const user = { plane: 'dashboard', payload: { sub: 'u1', tenantId: 'acme' } }

    it('names the dashboard user when the key header does not authenticate', async () => {
      const f = build({ inspected: null })
      f.extractAccessToken.mockReturnValue('tok')
      f.verifyAccessToken.mockResolvedValueOnce(user)
      await expect(f.identity.identify({ headers: { 'x-api-key': 'junk' } })).resolves.toEqual({
        tenantId: 'acme',
        subjectId: 'u1'
      })
    })

    it('names the key when the key header authenticates, without reading the token', async () => {
      const f = build({ inspected: { tenantId: 'acme', keyId: UUID } })
      f.extractAccessToken.mockReturnValue('tok')
      f.verifyAccessToken.mockResolvedValueOnce(user)
      await expect(f.identity.identify(withKey())).resolves.toEqual({
        tenantId: 'acme',
        subjectId: UUID
      })
      expect(f.verifyAccessToken).not.toHaveBeenCalled()
    })

    it('names nobody for a key of a reserved tenant, even beside a valid dashboard token', async () => {
      const f = build({ inspected: { tenantId: '~acme', keyId: UUID } })
      f.extractAccessToken.mockReturnValue('tok')
      f.verifyAccessToken.mockResolvedValueOnce(user)
      await expect(f.identity.identify(withKey())).resolves.toBeUndefined()
      expect(f.verifyAccessToken).not.toHaveBeenCalled()
    })
  })

  describe('the request the tenant binding sees', () => {
    /** The `request` option a dashboard verification was handed. */
    async function seenBy(request: object): Promise<unknown> {
      const f = build()
      f.extractAccessToken.mockReturnValue('tok')
      await f.identity.identify(request)
      return (f.verifyAccessToken.mock.calls[0] as unknown[])[1]
    }

    it('carries the headers, the url and the socket peer of an HTTP request', async () => {
      const headers = { host: 'internal', 'x-forwarded-host': 'acme.example' }
      const seen = await seenBy({ headers, url: '/me', socket: { remoteAddress: '10.0.0.1' } })
      expect(seen).toMatchObject({
        request: { headers, url: '/me', remoteAddress: '10.0.0.1' }
      })
    })

    it('reads a request that keeps its headers and socket on its prototype, as a Node request does', async () => {
      const headers = { 'x-forwarded-host': 'acme.example' }
      const request = Object.create({ headers, socket: { remoteAddress: '10.0.0.2' } })
      const seen = await seenBy(request)
      expect(seen).toMatchObject({ request: { headers, remoteAddress: '10.0.0.2' } })
    })

    it.each([[{}], [{ headers: null }], [{ headers: 'x', socket: null }]])(
      'carries empty headers and no peer for %p, a request that has neither',
      async (request) => {
        const seen = (await seenBy(request)) as { request: object }
        expect(seen.request).toEqual({ headers: {} })
      }
    )

    it('carries no peer when the request has no socket address', async () => {
      const seen = (await seenBy({ headers: {}, socket: {} })) as { request: object }
      expect(seen.request).not.toHaveProperty('remoteAddress')
    })

    it('carries no peer for a socket address that is not text', async () => {
      const seen = (await seenBy({ headers: {}, socket: { remoteAddress: 7 } })) as {
        request: object
      }
      expect(seen.request).not.toHaveProperty('remoteAddress')
    })
  })

  describe('an outage', () => {
    it('names nobody, never throws, and logs at most once per window', async () => {
      const { identity, identityOf } = build()
      identityOf.mockRejectedValue(new Error('store down'))
      await expect(identity.identify(withKey())).resolves.toBeUndefined()
      await expect(identity.identify(withKey())).resolves.toBeUndefined()
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0]?.[0]).toMatchObject({
        event: 'AUTH_RATE_LIMIT_IDENTITY_UNAVAILABLE',
        reason: 'unavailable'
      })
      jest.setSystemTime(Date.now() + 31_000)
      await identity.identify(withKey())
      expect(warn).toHaveBeenCalledTimes(2)
    })

    it('does not put the fault text in the log', async () => {
      const { identity, identityOf } = build()
      identityOf.mockRejectedValue(new Error('secret-host-name:5432'))
      await identity.identify(withKey())
      expect(JSON.stringify(warn.mock.calls)).not.toContain('secret-host-name')
    })

    it('logs again once a full window has passed, and not a moment before', async () => {
      const { identity, identityOf } = build()
      identityOf.mockRejectedValue(new Error('store down'))
      await identity.identify(withKey())
      jest.setSystemTime(Date.now() + 29_999)
      await identity.identify(withKey())
      expect(warn).toHaveBeenCalledTimes(1)
      jest.setSystemTime(Date.now() + 1)
      await identity.identify(withKey())
      expect(warn).toHaveBeenCalledTimes(2)
    })

    it('treats a fault that is not an AuthException from the token verifier as an outage', async () => {
      const f = build()
      f.extractAccessToken.mockReturnValue('tok')
      f.verifyAccessToken.mockRejectedValue(new Error('store down'))
      await expect(f.identity.identify({ headers: {} })).resolves.toBeUndefined()
      expect(warn).toHaveBeenCalledTimes(1)
    })

    it('treats an internal refusal from the verifier as an outage', async () => {
      const f = build()
      f.extractAccessToken.mockReturnValue('tok')
      f.verifyAccessToken.mockRejectedValue(new AuthException(AUTH_ERROR_CODES.INTERNAL))
      await expect(f.identity.identify({ headers: {} })).resolves.toBeUndefined()
      expect(warn).toHaveBeenCalledTimes(1)
    })

    it('treats a service-unavailable refusal from the verifier as an outage', async () => {
      const f = build()
      f.extractAccessToken.mockReturnValue('tok')
      f.verifyAccessToken.mockRejectedValue(new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE))
      await expect(f.identity.identify({ headers: {} })).resolves.toBeUndefined()
      expect(warn).toHaveBeenCalledTimes(1)
    })
  })

  describe('the plane list', () => {
    it('does not read the platform token when only the dashboard plane is on', async () => {
      const f = build({ planes: ['dashboard'] })
      f.extractPlatformAccessToken.mockReturnValue('ptok')
      await expect(f.identity.identify({ headers: {} })).resolves.toBeUndefined()
      expect(f.extractPlatformAccessToken).not.toHaveBeenCalled()
      expect(f.verifyAccessToken).not.toHaveBeenCalled()
    })

    it('does not verify an empty token', async () => {
      const f = build()
      f.extractAccessToken.mockReturnValue('')
      f.extractPlatformAccessToken.mockReturnValue('')
      await expect(f.identity.identify({ headers: {} })).resolves.toBeUndefined()
      expect(f.verifyAccessToken).not.toHaveBeenCalled()
    })

    it('reads the platform token and never the dashboard token when only the platform plane is on', async () => {
      const f = build({ planes: ['platform'] })
      f.extractAccessToken.mockReturnValue('tok')
      f.extractPlatformAccessToken.mockReturnValue('ptok')
      f.verifyAccessToken.mockResolvedValue({ plane: 'platform', payload: { sub: 'p1' } })
      await expect(f.identity.identify({ headers: {} })).resolves.toEqual({
        tenantId: AUTH_RATE_LIMIT_PLATFORM_TENANT,
        subjectId: 'p1'
      })
      expect(f.extractAccessToken).not.toHaveBeenCalled()
    })
  })

  describe('per request', () => {
    it('resolves once for a request however often it is asked', async () => {
      const { identity, identityOf } = build({ inspected: { tenantId: 'acme', keyId: UUID } })
      const request = withKey()
      const [a, b] = await Promise.all([identity.identify(request), identity.identify(request)])
      expect(a).toBe(b)
      expect(identityOf).toHaveBeenCalledTimes(1)
    })

    it('attaches nothing to the request', async () => {
      const { identity } = build({ inspected: { tenantId: 'acme', keyId: UUID } })
      const request = withKey()
      await identity.identify(request)
      expect(Object.getOwnPropertyNames(request).sort()).toEqual(['headers'])
      expect(Object.getOwnPropertySymbols(request)).toEqual([])
    })

    it.each([[undefined], [null], ['text'], [42]])(
      'names nobody for %p, a request that is not an object',
      async (request) => {
        const { identity } = build()
        await expect(identity.identify(request)).resolves.toBeUndefined()
      }
    )
  })
})
