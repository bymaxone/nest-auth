/**
 * @jest-environment @stryker-mutator/jest-runner/jest-env/jsdom
 */

/**
 * What `AuthProvider` shows when the REAL cookie client meets an expired access token and a refresh
 * that does not answer with a refusal. Only `fetch` is faked: the auth fetch, the client and the
 * provider are the shipped ones.
 *
 * Only a refusal of the refresh credential ends the session. A throttle, an outage, a network
 * failure and a refresh that never answers decide nothing about it, so the user stays signed in and
 * a later check, which refreshes again, recovers.
 */

import { runInThisContext } from 'node:vm'

import { act, render } from '@testing-library/react'

import { createAuthClient } from '../../client/createAuthClient'
import { AuthProvider } from '../AuthProvider'
import { useSession } from '../useSession'

import { MOCK_USER } from './_testHelpers'

/** The jsdom environment has no `Response`; the worker's own Node realm does. */
const NodeResponse = runInThisContext('Response') as typeof Response

/** A real macrotask turn: a `Response` body resolves on the event loop, not as a microtask. */
const nodeSetImmediate = runInThisContext('setImmediate') as (done: () => void) => unknown

const API = 'https://api.test'
const TIMEOUT_MS = 1000
const REVALIDATE_MS = 5000

/** The refresh route of a client that talks to the API itself, not through the Next.js route. */
const DIRECT_REFRESH = '/auth/refresh'

/** The account the recovered check answers with, so the state proves the second answer applied. */
const RECOVERED_USER = { ...MOCK_USER, email: 'recovered@example.test', name: 'Recovered' }

/** What the next refresh call does: an answer, a network failure, or no answer until aborted. */
type RefreshStep = Response | Error | 'hang'

const json = (status: number, body: unknown): Response =>
  new NodeResponse(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })

const meOk = (user: typeof MOCK_USER) => (): Response => json(200, user)
const meExpired = (): Response => json(401, { error: { code: 'auth.token_invalid' } })

/** What the fake server was asked, and anything it was asked that nobody scripted. */
interface Calls {
  me: number
  refresh: number
  unscripted: string[]
}

/** A server whose `me` and refresh answer from queues, counting what it is asked. */
function scriptedFetch(me: Array<() => Response>, refresh: RefreshStep[], calls: Calls): jest.Mock {
  return jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.endsWith('/client-refresh') || url.endsWith(DIRECT_REFRESH)) {
      calls.refresh++
      const step = refresh.shift()
      if (step === undefined) {
        calls.unscripted.push(url)
        throw new Error('unscripted refresh')
      }
      if (step === 'hang') {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        })
      }
      if (step instanceof Error) throw step
      return step
    }
    calls.me++
    const next = me.shift()
    if (next === undefined) {
      calls.unscripted.push(url)
      throw new Error('unscripted me')
    }
    return next()
  })
}

function Probe() {
  const { status, user } = useSession()
  return <div data-testid="state">{`${status}:${user?.email ?? 'none'}`}</div>
}

/** One state of the provider and the calls made up to it. */
interface Snapshot {
  state: string | null
  me: number
  refresh: number
}

/**
 * Mounts a signed-in provider and lets two revalidation ticks meet an expired token. The first
 * tick's refresh answers `failing`; the second tick's refresh succeeds and its retried check
 * answers the recovered account.
 */
async function run(failing: RefreshStep, direct = false) {
  const calls: Calls = { me: 0, refresh: 0, unscripted: [] }
  const meQueue = [meOk(MOCK_USER), meExpired, meExpired, meOk(RECOVERED_USER)]
  const refreshQueue: RefreshStep[] = [failing, json(200, {})]
  globalThis.fetch = scriptedFetch(meQueue, refreshQueue, calls)
  const onSessionExpired = jest.fn()
  const view = render(
    <AuthProvider
      client={createAuthClient({
        baseUrl: API,
        timeout: TIMEOUT_MS,
        ...(direct ? { refreshEndpoint: DIRECT_REFRESH } : {})
      })}
      onSessionExpired={onSessionExpired}
      revalidateInterval={REVALIDATE_MS}
    >
      <Probe />
    </AuthProvider>
  )
  const settle = async (): Promise<void> => {
    await act(async () => {
      for (let i = 0; i < 10; i++) await new Promise<void>((done) => nodeSetImmediate(done))
    })
  }
  const snapshot = (): Snapshot => ({
    state: view.getByTestId('state').textContent,
    me: calls.me,
    refresh: calls.refresh
  })
  const advance = async (ms: number): Promise<void> => {
    await act(async () => {
      jest.advanceTimersByTime(ms)
    })
    await settle()
  }
  await settle()
  const first = snapshot()
  await advance(REVALIDATE_MS)
  // A refresh that never answers is cut by the wrapper's own timeout, not by the test.
  if (failing === 'hang') await advance(TIMEOUT_MS)
  const afterFailure = snapshot()
  await advance(REVALIDATE_MS)
  const afterRecovery = snapshot()
  return { first, afterFailure, afterRecovery, onSessionExpired, calls, meQueue, refreshQueue }
}

const SIGNED_IN = `authenticated:${MOCK_USER.email}`

describe('AuthProvider over the cookie client, a refresh that decides nothing', () => {
  const realFetch = globalThis.fetch
  beforeEach(() => {
    jest.useFakeTimers()
  })
  afterEach(() => {
    jest.useRealTimers()
    globalThis.fetch = realFetch
  })

  // Scenario: the access token expired and the refresh answers a throttle, an outage, nothing at
  // all, or never. Expected: the user stays, the host is not told the session expired, and the next
  // check, whose access token is still expired, refreshes again and applies its answer.
  it.each([
    ['a 429', (): RefreshStep => json(429, { error: { code: 'auth.too_many_requests' } })],
    ['a 503', (): RefreshStep => json(503, { error: { code: 'auth.internal' } })],
    ['a rejected fetch', (): RefreshStep => new TypeError('Failed to fetch')],
    ['a refresh that times out', (): RefreshStep => 'hang']
  ])('keeps the user signed in when the refresh is %s, and recovers', async (_label, step) => {
    const out = await run(step())

    expect(out.first).toEqual({ state: SIGNED_IN, me: 1, refresh: 0 })
    expect(out.afterFailure).toEqual({ state: SIGNED_IN, me: 2, refresh: 1 })
    expect(out.onSessionExpired).not.toHaveBeenCalled()
    expect(out.afterRecovery).toEqual({
      state: `authenticated:${RECOVERED_USER.email}`,
      me: 4,
      refresh: 2
    })
    expect(out.calls.unscripted).toEqual([])
    expect(out.meQueue).toHaveLength(0)
    expect(out.refreshQueue).toHaveLength(0)
  })

  // Scenario: the refresh credential is refused. Expected: the session ends, once.
  it('ends the session and tells the host once when the refresh answers 401', async () => {
    const out = await run(json(401, { error: { code: 'auth.refresh_token_invalid' } }))

    expect(out.first).toEqual({ state: SIGNED_IN, me: 1, refresh: 0 })
    expect(out.afterFailure).toEqual({ state: 'unauthenticated:none', me: 2, refresh: 1 })
    expect(out.onSessionExpired).toHaveBeenCalledTimes(1)
    expect(out.calls.unscripted).toEqual([])
  })
})

describe('AuthProvider over the cookie client calling the API directly, a 403 from the refresh', () => {
  const realFetch = globalThis.fetch
  beforeEach(() => {
    jest.useFakeTimers()
  })
  afterEach(() => {
    jest.useRealTimers()
    globalThis.fetch = realFetch
  })

  // Scenario: the refresh answers a 403 whose code says the credential or the account is refused.
  // Expected: the session ends and the host is told once.
  it.each(['auth.account_suspended', 'auth.email_not_verified'])(
    'ends the session and tells the host once when the refresh answers 403 %s',
    async (code) => {
      const out = await run(json(403, { error: { code } }), true)

      expect(out.afterFailure).toEqual({ state: 'unauthenticated:none', me: 2, refresh: 1 })
      expect(out.onSessionExpired).toHaveBeenCalledTimes(1)
      expect(out.calls.unscripted).toEqual([])
    }
  )

  // Scenario: the origin guard refuses the request. Expected: it says nothing about the credential,
  // so the user stays.
  it('keeps the user signed in when the refresh answers 403 auth.untrusted_origin', async () => {
    const out = await run(json(403, { error: { code: 'auth.untrusted_origin' } }), true)

    expect(out.afterFailure).toEqual({ state: SIGNED_IN, me: 2, refresh: 1 })
    expect(out.onSessionExpired).not.toHaveBeenCalled()
  })
})
