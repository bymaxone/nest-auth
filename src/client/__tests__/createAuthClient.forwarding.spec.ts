/**
 * What `createAuthClient` hands to the fetch wrapper it builds. Every option of `AuthClientConfig`
 * that the wrapper understands must reach it; an option the client accepts and silently drops is a
 * callback that never fires.
 */

import { createAuthClient } from '../createAuthClient'

describe('createAuthClient — forwarding the wrapper options', () => {
  const realFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = realFetch
  })

  // `onRefreshFailed` is declared on `AuthClientConfig` through `AuthFetchConfig`, so a consumer
  // who passes it must hear about a refresh that failed: the client forwards it to its wrapper.
  it('calls onRefreshFailed when the refresh behind a 401 is refused', async () => {
    const fetchMock = jest.fn(async () => new Response(null, { status: 401 }))
    globalThis.fetch = fetchMock as unknown as typeof fetch
    const onRefreshFailed = jest.fn()
    const client = createAuthClient({ baseUrl: 'https://api.example.com', onRefreshFailed })

    await client.getMe().catch(() => undefined)

    expect(onRefreshFailed).toHaveBeenCalledTimes(1)
    expect(onRefreshFailed).toHaveBeenCalledWith({ ok: false, reason: 'rejected', status: 401 })
  })

  // Forwarding the config whole must not turn an option the caller left out into a different
  // behaviour: an option passed as `undefined` takes the same default as one never mentioned.
  it('behaves as if the options were omitted when they are passed as undefined', async () => {
    const run = async (extra: object): Promise<Array<[string, RequestCredentials | undefined]>> => {
      const calls: Array<[string, RequestCredentials | undefined]> = []
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push([String(input), init?.credentials])
        return new Response(null, { status: 401 })
      }) as typeof fetch
      const client = createAuthClient({ baseUrl: 'https://api.example.com', ...extra } as never)
      await client.getMe().catch(() => undefined)
      return calls
    }

    const omitted = await run({})
    const undefinedOptions = await run({
      refreshEndpoint: undefined,
      credentials: undefined,
      defaultHeaders: undefined,
      onSessionExpired: undefined,
      onRefreshFailed: undefined,
      timeout: undefined
    })

    expect(omitted).toHaveLength(2)
    expect(undefinedOptions).toEqual(omitted)
    expect(omitted.every(([, credentials]) => credentials === 'include')).toBe(true)
  })
})
