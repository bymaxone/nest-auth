/**
 * A refresh route that is told apart by its query (`/rpc?op=refresh`) is matched with its query:
 * a 401 from another operation of the same path still refreshes, and a 401 from the refresh
 * operation itself is returned as it came.
 */

import { createAuthFetch } from '../createAuthFetch'
import { FakeLocks, installPage, uninstallPage } from './fakeBrowser'

const API = 'https://api.test'
const REFRESH = `${API}/rpc?op=refresh`

const unauthorized = (): Response =>
  new Response(JSON.stringify({ error: { code: 'auth.token_invalid' } }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' }
  })

let calls: string[]

beforeEach(() => {
  calls = []
  installPage(new FakeLocks())
})

afterEach(() => {
  uninstallPage()
})

describe('a refresh route told apart by its query', () => {
  it('refreshes and retries after a 401 from another operation of the same path', async () => {
    let meAnswers = 0
    globalThis.fetch = jest.fn((input: RequestInfo | URL) => {
      const url = String(input)
      calls.push(url)
      if (url === REFRESH) return Promise.resolve(new Response('{}', { status: 200 }))
      meAnswers++
      return Promise.resolve(meAnswers === 1 ? unauthorized() : new Response('{}', { status: 200 }))
    })

    const answer = await createAuthFetch({ baseUrl: API, refreshEndpoint: REFRESH })('/rpc?op=me')

    expect(answer.status).toBe(200)
    expect(calls).toEqual([`${API}/rpc?op=me`, REFRESH, `${API}/rpc?op=me`])
  })

  it('returns a 401 from the refresh operation itself without another refresh', async () => {
    globalThis.fetch = jest.fn((input: RequestInfo | URL) => {
      calls.push(String(input))
      return Promise.resolve(unauthorized())
    })

    const answer = await createAuthFetch({ baseUrl: API, refreshEndpoint: REFRESH })(
      '/rpc?op=refresh'
    )

    expect(answer.status).toBe(401)
    expect(calls).toEqual([REFRESH])
  })
})
