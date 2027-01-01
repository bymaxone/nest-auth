/**
 * A refresh the tenant gate refuses leaves the session alone and says why: the failure that both
 * wrappers report carries the tenant code, and the `getMe` that awaited it throws that code
 * instead of reading the left-over 401 as an expired session.
 */

import { AUTH_ERROR_CODES } from '@bymax-one/nest-auth/shared'

import { createAuthClient } from '../createAuthClient'
import { createAuthFetch } from '../createAuthFetch'
import { createBearerAuthClient } from '../createBearerAuthClient'
import { createBearerAuthFetch } from '../createBearerAuthFetch'
import { createMemoryTokenStore } from '../tokenStore'
import { failedRotationError } from '../transientRefresh'

const BASE = 'https://api.example.com'

/** A JSON response; `undefined` sends no body at all. */
function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status })
}

const expired = (): Response => json(401, { error: { code: AUTH_ERROR_CODES.TOKEN_INVALID } })

const REFUSALS = [
  ['a suspended tenant', 403, AUTH_ERROR_CODES.TENANT_SUSPENDED],
  ['an unknown tenant', 404, AUTH_ERROR_CODES.TENANT_NOT_FOUND]
] as const

/** Answers each call with the next response of `answers`, in order. */
function answer(...answers: Response[]): jest.Mock {
  const spy = jest.fn()
  for (const next of answers) spy.mockResolvedValueOnce(next)
  globalThis.fetch = spy
  return spy
}

afterEach(() => {
  jest.restoreAllMocks()
})

describe('the cookie wrapper on a tenant-refused refresh', () => {
  it.each(REFUSALS)(
    'reports %s with its code and keeps the session',
    async (_why, status, code) => {
      answer(expired(), json(status, { error: { code } }))
      const onRefreshFailed = jest.fn()
      const onSessionExpired = jest.fn()

      await createAuthFetch({ baseUrl: BASE, onRefreshFailed, onSessionExpired })('/api/users')

      expect(onRefreshFailed).toHaveBeenCalledWith({
        ok: false,
        reason: 'unavailable',
        status,
        code
      })
      expect(onSessionExpired).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['an untrusted origin', 403, { error: { code: AUTH_ERROR_CODES.UNTRUSTED_ORIGIN } }],
    ['a 404 without a body', 404, undefined],
    ['a 403 without a code', 403, { message: 'Forbidden' }]
  ] as const)('reports %s without a code', async (_why, status, body) => {
    answer(expired(), json(status, body))
    const onRefreshFailed = jest.fn()

    await createAuthFetch({ baseUrl: BASE, onRefreshFailed })('/api/users')

    expect(onRefreshFailed).toHaveBeenCalledWith({ ok: false, reason: 'unavailable', status })
  })

  it.each(REFUSALS)(
    'throws the code from the getMe that awaited %s',
    async (_why, status, code) => {
      answer(expired(), json(status, { error: { code } }))
      const onSessionExpired = jest.fn()
      const client = createAuthClient({ baseUrl: BASE, onSessionExpired })

      await expect(client.getMe()).rejects.toMatchObject({ code, status: 0 })
      expect(onSessionExpired).not.toHaveBeenCalled()
    }
  )
})

describe('the bearer wrapper on a tenant-refused refresh', () => {
  const store = (): ReturnType<typeof createMemoryTokenStore> =>
    createMemoryTokenStore({ accessToken: 'a1', refreshToken: 'r1' })

  it.each(REFUSALS)('reports %s with its code and keeps the pair', async (_why, status, code) => {
    answer(expired(), json(status, { error: { code } }))
    const tokenStore = store()
    const clear = jest.spyOn(tokenStore, 'clear')
    const onRefreshFailed = jest.fn()
    const onSessionExpired = jest.fn()

    await createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore,
      onRefreshFailed,
      onSessionExpired
    })('/api/users')

    expect(onRefreshFailed).toHaveBeenCalledWith({ ok: false, reason: 'unavailable', status, code })
    expect(onSessionExpired).not.toHaveBeenCalled()
    expect(clear).not.toHaveBeenCalled()
  })

  it.each(REFUSALS)('throws the code from refresh() on %s', async (_why, status, code) => {
    answer(json(status, { error: { code } }))
    const client = createBearerAuthClient({ baseUrl: BASE, tokenStore: store() })

    await expect(client.refresh()).rejects.toMatchObject({ code, status: 0 })
  })

  it('reports an untrusted origin on a 403 with status 0 and no code', async () => {
    answer(json(403, { error: { code: AUTH_ERROR_CODES.UNTRUSTED_ORIGIN } }))
    const client = createBearerAuthClient({ baseUrl: BASE, tokenStore: store() })

    await expect(client.refresh()).rejects.toMatchObject({ code: undefined, status: 0 })
  })
})

describe('failedRotationError — a coded failure that has no status', () => {
  it('keeps status 0 and the code', () => {
    const error = failedRotationError({
      ok: false,
      reason: 'unavailable',
      status: null,
      code: AUTH_ERROR_CODES.TENANT_SUSPENDED
    })

    expect(error).toMatchObject({ code: AUTH_ERROR_CODES.TENANT_SUSPENDED, status: 0 })
  })

  it('names the reason in its message and carries it in the body it reports', () => {
    const error = failedRotationError({
      ok: false,
      reason: 'unavailable',
      status: 403,
      code: AUTH_ERROR_CODES.TENANT_SUSPENDED
    })

    expect(error.message).toBe('Refresh failed: unavailable')
    expect(error.body).toEqual({
      message: 'Refresh failed: unavailable',
      error: 'Error',
      statusCode: 403,
      code: AUTH_ERROR_CODES.TENANT_SUSPENDED
    })
  })
})
