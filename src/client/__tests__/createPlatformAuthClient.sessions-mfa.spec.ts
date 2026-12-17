/**
 * Tests for the platform session revocation and MFA management calls of `createPlatformAuthClient`:
 * verb, URL, body and token of each call, 204 handling, the server's refusals, and the rotation a
 * 401 triggers on them.
 */

import { AuthClientError } from '@bymax-one/nest-auth/shared'

import { createPlatformAuthClient } from '../createPlatformAuthClient'
import { type AuthTokens, createMemoryTokenStore } from '../tokenStore'

type FetchSpy = jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]>

const BASE = 'https://api.example.com'
const PAIR: AuthTokens = { accessToken: 'access-1', refreshToken: 'refresh-1' }
const SETUP = { secret: 'S', qrCodeUri: 'otpauth://x', recoveryCodes: ['a', 'b'] }

let fetchSpy: FetchSpy

beforeEach(() => {
  fetchSpy = jest.fn()
  globalThis.fetch = fetchSpy
})

/** A response with a JSON body, or none. */
function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status })
}

/** A client over a store that holds a pair. */
function signedIn(): { platform: ReturnType<typeof createPlatformAuthClient> } {
  const store = createMemoryTokenStore(PAIR)
  return { platform: createPlatformAuthClient({ baseUrl: BASE, tokenStore: store }) }
}

/** What the first fetch call sent. */
function firstCall(): {
  url: string
  method: string | undefined
  auth: string | null
  body: unknown
} {
  const [input, init] = fetchSpy.mock.calls[0] ?? []
  const raw = init?.body
  return {
    url: String(input),
    method: init?.method,
    auth: new Headers(init?.headers).get('authorization'),
    body: typeof raw === 'string' ? JSON.parse(raw) : undefined
  }
}

describe('createPlatformAuthClient — session revocation and MFA management', () => {
  it('revokes every session with a DELETE that carries the access token and no body', async () => {
    const { platform } = signedIn()
    fetchSpy.mockResolvedValueOnce(json(204))

    await expect(platform.revokeAllSessions()).resolves.toBeUndefined()

    expect(firstCall()).toEqual({
      url: `${BASE}/auth/platform/sessions`,
      method: 'DELETE',
      auth: 'Bearer access-1',
      body: undefined
    })
  })

  it('starts enrollment and returns what the server answered, with no password field when none is given', async () => {
    const { platform } = signedIn()
    fetchSpy.mockResolvedValueOnce(json(200, SETUP))

    await expect(platform.setupMfa()).resolves.toEqual(SETUP)

    const sent = firstCall()
    expect(sent.url).toBe(`${BASE}/auth/platform/mfa/setup`)
    expect(sent.method).toBe('POST')
    expect(sent.auth).toBe('Bearer access-1')
    expect(sent.body).toEqual({})
  })

  it('sends the password of an enrollment that asks for one', async () => {
    const { platform } = signedIn()
    fetchSpy.mockResolvedValueOnce(json(200, SETUP))

    await platform.setupMfa({ password: 'pw' })

    expect(firstCall().body).toEqual({ password: 'pw' })
  })

  it.each([
    ['verifyEnableMfa', 'platform/mfa/verify-enable'],
    ['disableMfa', 'platform/mfa/disable']
  ] as const)(
    'sends the code of %s to %s and resolves with nothing on 204',
    async (name, route) => {
      const { platform } = signedIn()
      fetchSpy.mockResolvedValueOnce(json(204))

      await expect(platform[name]('123456')).resolves.toBeUndefined()

      expect(firstCall()).toEqual({
        url: `${BASE}/auth/${route}`,
        method: 'POST',
        auth: 'Bearer access-1',
        body: { code: '123456' }
      })
    }
  )

  it('replaces the recovery codes and returns the new ones', async () => {
    const { platform } = signedIn()
    fetchSpy.mockResolvedValueOnce(json(200, { recoveryCodes: ['x', 'y'] }))

    await expect(platform.regenerateMfaRecoveryCodes('123456')).resolves.toEqual({
      recoveryCodes: ['x', 'y']
    })

    expect(firstCall().url).toBe(`${BASE}/auth/platform/mfa/recovery-codes`)
    expect(firstCall().body).toEqual({ code: '123456' })
  })

  it.each([
    [
      'revokeAllSessions',
      (p: ReturnType<typeof createPlatformAuthClient>) => p.revokeAllSessions()
    ],
    ['setupMfa', (p: ReturnType<typeof createPlatformAuthClient>) => p.setupMfa()],
    ['verifyEnableMfa', (p: ReturnType<typeof createPlatformAuthClient>) => p.verifyEnableMfa('1')],
    ['disableMfa', (p: ReturnType<typeof createPlatformAuthClient>) => p.disableMfa('1')],
    [
      'regenerateMfaRecoveryCodes',
      (p: ReturnType<typeof createPlatformAuthClient>) => p.regenerateMfaRecoveryCodes('1')
    ]
  ])('rejects %s with the status and code of a refusal', async (_name, call) => {
    const { platform } = signedIn()
    fetchSpy.mockResolvedValueOnce(
      json(400, { error: { code: 'auth.mfa_invalid_code', message: 'no' } })
    )

    const failure: unknown = await call(platform).catch((err: unknown) => err)

    expect(failure).toBeInstanceOf(AuthClientError)
    expect((failure as AuthClientError).status).toBe(400)
    expect((failure as AuthClientError).code).toBe('auth.mfa_invalid_code')
  })

  it('rotates through platform/refresh on an expired-token 401 and retries the revocation once', async () => {
    const { platform } = signedIn()
    fetchSpy
      .mockResolvedValueOnce(json(401))
      .mockResolvedValueOnce(
        json(200, {
          admin: { id: 'a1', email: 'r@e.com', name: 'R', role: 'admin', status: 'active' },
          accessToken: 'access-2',
          refreshToken: 'refresh-2'
        })
      )
      .mockResolvedValueOnce(json(204))

    await platform.revokeAllSessions()

    expect(fetchSpy.mock.calls.map(([input]) => String(input))).toEqual([
      `${BASE}/auth/platform/sessions`,
      `${BASE}/auth/platform/refresh`,
      `${BASE}/auth/platform/sessions`
    ])
    expect(new Headers(fetchSpy.mock.calls[2]?.[1]?.headers).get('authorization')).toBe(
      'Bearer access-2'
    )
  })
})
