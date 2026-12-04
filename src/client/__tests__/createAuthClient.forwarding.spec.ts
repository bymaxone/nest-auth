/**
 * What `createAuthClient` hands to the fetch wrapper it builds. Every option of `AuthClientConfig`
 * that the wrapper understands must reach it; an option the client accepts and silently drops is a
 * callback that never fires.
 */

import { type AuthClientConfig, createAuthClient } from '../createAuthClient'

/** The options the prototype and getter cases carry, all present. */
type FullOptions = Required<
  Pick<AuthClientConfig, 'baseUrl' | 'refreshEndpoint' | 'credentials' | 'onRefreshFailed'>
>

/** The headers of a request, as sorted pairs a test can compare. */
function headersOf(headers: HeadersInit | undefined): Array<[string, string]> {
  const pairs: Array<[string, string]> = []
  new Headers(headers).forEach((value, name) => pairs.push([name, value]))
  return pairs.sort()
}

describe('createAuthClient — forwarding the wrapper options', () => {
  const realFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = realFetch
  })

  // `onRefreshFailed` is declared on `AuthClientConfig` through `AuthFetchConfig`, so a consumer
  // who passes it must hear about a refresh that failed: the client forwards it to its wrapper.
  it('calls onRefreshFailed when the refresh behind a 401 is refused', async () => {
    globalThis.fetch = jest.fn(async () => new Response(null, { status: 401 }))
    const onRefreshFailed = jest.fn()
    const client = createAuthClient({ baseUrl: 'https://api.example.com', onRefreshFailed })

    await client.getMe().catch(() => undefined)

    expect(onRefreshFailed).toHaveBeenCalledTimes(1)
    expect(onRefreshFailed).toHaveBeenCalledWith({ ok: false, reason: 'rejected', status: 401 })
  })

  // An option passed as `undefined` takes the same default as one never mentioned. Compares the
  // URL, the credentials policy and the headers of every request the two clients issue.
  it('issues the same requests when the options are passed as undefined as when omitted', async () => {
    type Call = [string, RequestCredentials | undefined, Array<[string, string]>]
    const run = async (extra: object): Promise<Call[]> => {
      const calls: Call[] = []
      globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push([String(input), init?.credentials, headersOf(init?.headers)])
        return new Response(null, { status: 401 })
      })
      const client = createAuthClient({ baseUrl: 'https://api.example.com', ...extra })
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

  // The client reads each option by name, so a config whose options live on its prototype or behind
  // getters is honoured as fully as a plain literal: an object rest would copy neither.
  it.each([
    [
      'inherits its options from a prototype',
      (options: FullOptions): AuthClientConfig =>
        Object.assign(Object.create(options) as AuthClientConfig, { baseUrl: options.baseUrl })
    ],
    [
      'is a class instance that exposes its options as getters',
      (options: FullOptions): AuthClientConfig =>
        new (class implements AuthClientConfig {
          readonly baseUrl = options.baseUrl
          get refreshEndpoint(): string {
            return options.refreshEndpoint
          }
          get credentials(): RequestCredentials {
            return options.credentials
          }
          get onRefreshFailed(): FullOptions['onRefreshFailed'] {
            return options.onRefreshFailed
          }
        })()
    ]
  ])('honours the options of a config that %s', async (_why, build) => {
    const calls: Array<[string, RequestCredentials | undefined]> = []
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push([String(input), init?.credentials])
      return new Response(null, { status: 401 })
    })
    const onRefreshFailed = jest.fn()
    const client = createAuthClient(
      build({
        baseUrl: 'https://api.example.com',
        refreshEndpoint: '/custom/refresh',
        credentials: 'omit',
        onRefreshFailed
      })
    )

    await client.getMe().catch(() => undefined)

    expect(calls).toEqual([
      ['https://api.example.com/auth/me', 'omit'],
      ['/custom/refresh', 'omit']
    ])
    expect(onRefreshFailed).toHaveBeenCalledTimes(1)
  })

  // The route prefix reaches the wrapper too: its refresh skip list is built from it, so a 401 from
  // a sign-in under a custom prefix is the answer to the credentials and is not retried behind a
  // refresh. With the default list this call would be followed by a second one.
  it('skips the refresh for a sign-in 401 under a custom route prefix', async () => {
    const fetchMock = jest.fn(async () => new Response(null, { status: 401 }))
    globalThis.fetch = fetchMock
    const client = createAuthClient({
      baseUrl: 'https://api.example.com',
      routePrefix: 'authentication'
    })

    await client
      .login({ email: 'a@example.com', password: 'secret', tenantId: 't1' })
      .catch(() => undefined)

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
