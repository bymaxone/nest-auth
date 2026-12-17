/**
 * `updateProfile` sends the new name as `PATCH me` and answers the account the server returns, on
 * the cookie client and on the bearer client built over the same methods.
 */

import { AuthClientError } from '../../shared'
import { createAuthClient } from '../createAuthClient'
import { createBearerAuthClient } from '../createBearerAuthClient'
import { createMemoryTokenStore } from '../tokenStore'

const USER = { id: 'u1', email: 'a@e.test', name: 'Alice Doe', tenantId: 't1' }

const CLIENTS = [
  ['cookie', () => createAuthClient({ baseUrl: 'https://api.example.com' })],
  [
    'bearer',
    () =>
      createBearerAuthClient({
        baseUrl: 'https://api.example.com',
        tokenStore: createMemoryTokenStore({ accessToken: 'access', refreshToken: 'refresh' })
      })
  ]
] as const

/** Answers every request with `status` and `body`, and records what it was asked. */
function answering(status: number, body: unknown) {
  const mock = jest.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' }
      })
  )
  globalThis.fetch = mock
  return mock
}

describe('updateProfile', () => {
  const realFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it.each(CLIENTS)('sends PATCH /auth/me with the name from the %s client', async (_n, make) => {
    const fetchMock = answering(200, USER)
    const me = await make().updateProfile('Alice Doe')
    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(String(url)).toBe('https://api.example.com/auth/me')
    expect(init?.method).toBe('PATCH')
    expect(JSON.parse(String(init?.body))).toEqual({ name: 'Alice Doe' })
    expect(me).toEqual(USER)
  })

  it.each(CLIENTS)('names no account in the body of the %s client', async (_n, make) => {
    const fetchMock = answering(200, USER)
    await make().updateProfile('Alice Doe')
    const body: unknown = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))
    expect(Object.keys(body as object)).toEqual(['name'])
  })

  it.each(CLIENTS)('rejects with the status the %s client was refused with', async (_n, make) => {
    answering(400, { message: ['name must be longer'], error: 'Bad Request', statusCode: 400 })
    const caught = await make()
      .updateProfile('A')
      .catch((e: unknown) => e)
    expect(caught).toBeInstanceOf(AuthClientError)
    expect((caught as AuthClientError).status).toBe(400)
  })
})
