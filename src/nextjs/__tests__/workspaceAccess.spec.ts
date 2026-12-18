/**
 * Tests for the server-side workspace access reader: the request it makes, what each answer becomes,
 * and that a URL-supplied workspace id can neither make a page fail nor change the route asked.
 */

import { AuthClientError } from '@bymax-one/nest-auth/shared'

import { cookies } from 'next/headers'
import {
  MutableRequestCookiesAdapter,
  RequestCookiesAdapter
} from 'next/dist/server/web/spec-extension/adapters/request-cookies'
import { RequestCookies } from 'next/dist/compiled/@edge-runtime/cookies'

import { expectLinearScaling } from '../../shared/__tests__/_scaling'
import { createWorkspaceAccessReader } from '../helpers/workspaceAccess'

jest.mock('next/headers', () => ({ cookies: jest.fn() }))
// React's `cache` memoizes per request on the server and is a pass-through elsewhere; a Map stands in
// for one request so the wiring (the reader IS cached, by workspace id) can be observed.
jest.mock('react', () => ({
  ...jest.requireActual<typeof import('react')>('react'),
  cache: <A, R>(fn: (arg: A) => R) =>
    (() => {
      const seen = new Map<A, R>()
      return (arg: A): R => {
        if (!seen.has(arg)) seen.set(arg, fn(arg))
        return seen.get(arg) as R
      }
    })()
}))

const ACCESS = {
  workspace: {
    id: 'w1',
    name: 'Team',
    status: 'active',
    createdAt: '2026-01-01T00:00:00.000Z',
    deletionScheduledAt: null
  },
  role: 'editor'
}

/** The request cookies a server component sees, built the way Next builds them. */
const cookieJar = (header: string): Awaited<ReturnType<typeof cookies>> =>
  RequestCookiesAdapter.seal(new RequestCookies(new Headers({ cookie: header })))

const reply = (status: number, body: unknown = ACCESS): Response =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })

function build(answer: () => Response | Promise<Response> = () => reply(200)) {
  jest.mocked(cookies).mockResolvedValue(cookieJar('access_token=abc; has_session=1'))
  const send = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>(() =>
    Promise.resolve(answer())
  )
  const read = createWorkspaceAccessReader({ apiBase: 'https://api.example.test', fetch: send })
  return { read, send }
}

describe('createWorkspaceAccessReader', () => {
  it('reads the access of a workspace with the request cookies, and returns the answer', async () => {
    const { read, send } = build()

    await expect(read('w1')).resolves.toEqual(ACCESS)

    expect(send).toHaveBeenCalledTimes(1)
    const [url, init] = send.mock.calls[0] ?? []
    expect(url).toBe('https://api.example.test/auth/workspaces/w1/access')
    expect(init).toMatchObject({
      method: 'GET',
      cache: 'no-store',
      headers: { accept: 'application/json', cookie: 'access_token=abc; has_session=1' }
    })
    expect(init?.signal).toBeInstanceOf(AbortSignal)
  })

  /* A route handler's store prints `Set-Cookie` form, so its text is not a request header. Both stores
     must give the API the same pairs, with each value encoded again. */
  it.each([
    ['a server component', (jar: RequestCookies) => RequestCookiesAdapter.seal(jar)],
    ['a route handler', (jar: RequestCookies) => MutableRequestCookiesAdapter.wrap(jar)]
  ])('forwards only the request pairs from %s', async (_context, store) => {
    const { read, send } = build()
    const jar = new RequestCookies(new Headers({ cookie: 'who=alice; note=a%20b%3Bc' }))
    jest.mocked(cookies).mockResolvedValue(store(jar) as Awaited<ReturnType<typeof cookies>>)

    await read('w1')

    const [, init] = send.mock.calls[0] ?? []
    expect(init?.headers).toMatchObject({ cookie: 'who=alice; note=a%20b%3Bc' })
  })

  it.each([
    ['a slash', 'a/b', 'a%2Fb'],
    ['a dot-dot path', '../admin', '..%2Fadmin'],
    ['a query and a fragment', 'x?y#z', 'x%3Fy%23z'],
    ['a space', 'a b', 'a%20b']
  ])('encodes a workspace id with %s into one path segment', async (_name, id, encoded) => {
    const { read, send } = build()

    await read(id)

    expect(send.mock.calls[0]?.[0]).toBe(
      `https://api.example.test/auth/workspaces/${encoded}/access`
    )
  })

  it.each([
    [
      'a trailing slash on the base',
      'https://api.example.test/',
      'auth',
      'https://api.example.test/auth'
    ],
    [
      'a custom prefix',
      'https://api.example.test',
      'identity',
      'https://api.example.test/identity'
    ],
    [
      'a leading slash on the prefix',
      'https://api.example.test',
      '/identity',
      'https://api.example.test/identity'
    ],
    [
      'a trailing slash on the prefix',
      'https://api.example.test',
      'identity/',
      'https://api.example.test/identity'
    ],
    [
      'several slashes around the prefix',
      'https://api.example.test',
      '//identity//',
      'https://api.example.test/identity'
    ],
    [
      'several trailing slashes on the base',
      'https://api.example.test///',
      'auth',
      'https://api.example.test/auth'
    ],
    [
      'a prefix with a slash inside',
      'https://api.example.test',
      'a/b',
      'https://api.example.test/a/b'
    ],
    [
      'slashes around the prefix',
      'https://api.example.test',
      '/identity/',
      'https://api.example.test/identity'
    ],
    [
      'a base with a path',
      'https://api.example.test/v1',
      'auth',
      'https://api.example.test/v1/auth'
    ]
  ])('composes the URL with %s', async (_name, apiBase, routePrefix, expected) => {
    jest.mocked(cookies).mockResolvedValue(cookieJar(''))
    const send = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>(() =>
      Promise.resolve(reply(200))
    )
    const read = createWorkspaceAccessReader({ apiBase, routePrefix, fetch: send })

    await read('w1')

    expect(send.mock.calls[0]?.[0]).toBe(`${expected}/workspaces/w1/access`)
  })

  it.each(['active', 'pending_deletion', 'suspended', 'deleted'])(
    'returns a workspace whose status is %s',
    async (status) => {
      const body = { ...ACCESS, workspace: { ...ACCESS.workspace, status } }
      const { read } = build(() => reply(200, body))

      await expect(read('w1')).resolves.toEqual(body)
    }
  )

  it('returns a workspace whose deletion is scheduled', async () => {
    const body = {
      ...ACCESS,
      workspace: { ...ACCESS.workspace, deletionScheduledAt: '2026-02-01T00:00:00.000Z' }
    }
    const { read } = build(() => reply(200, body))

    await expect(read('w1')).resolves.toEqual(body)
  })

  // A pattern that backtracks quadratically on a long run of slashes grows with the square of the run.
  it('trims a long run of slashes from the prefix in linear time', async () => {
    jest.mocked(cookies).mockResolvedValue(cookieJar(''))
    const send = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>(() =>
      Promise.resolve(reply(200))
    )

    await expectLinearScaling(
      async (size) => {
        const hostile = `a${'/'.repeat(size)}b`
        const read = createWorkspaceAccessReader({
          apiBase: 'https://api.example.test',
          routePrefix: hostile,
          fetch: send
        })
        await read('w1')
        expect(send.mock.calls.at(-1)?.[0]).toBe(
          `https://api.example.test/${hostile}/workspaces/w1/access`
        )
      },
      5_000,
      100_000
    )
  })

  it.each([403, 404, 409])(
    'answers null for a %i, a workspace the caller cannot use',
    async (status) => {
      const { read } = build(() => reply(status, { error: { code: 'x' } }))

      await expect(read('w1')).resolves.toBeNull()
    }
  )

  // A host branches on the code, so the failed read carries what the API answered.
  it.each([
    ['the nested envelope', { error: { code: 'auth.account_banned', message: 'Banned' } }],
    ['the flat envelope', { statusCode: 403, code: 'auth.account_banned', message: 'Banned' }]
  ])('carries the code of %s on the error it throws', async (_shape, body) => {
    const { read } = build(() => reply(429, body))

    await expect(read('w1')).rejects.toMatchObject({
      code: 'auth.account_banned',
      message: 'Workspace access read failed with status 429'
    })
  })

  // A body that never arrives leaves the failure with its status alone.
  it('throws without a code when the failed answer has no readable body', async () => {
    const failed = reply(500, 'down')
    jest.spyOn(failed, 'text').mockRejectedValue(new TypeError('terminated'))
    const { read } = build(() => failed)

    await expect(read('w1')).rejects.toMatchObject({ status: 500, body: undefined })
  })

  it.each([401, 429, 500, 502])('throws an AuthClientError for a %i', async (status) => {
    const { read } = build(() => reply(status, { error: { code: 'x' } }))

    await expect(read('w1')).rejects.toMatchObject({
      name: 'AuthClientError',
      status,
      message: `Workspace access read failed with status ${status}`
    })
  })

  it.each([
    ['a non-JSON body', 'not json'],
    ['an array', []],
    ['null', null],
    ['a body without a role', { workspace: ACCESS.workspace }],
    ['a body with a numeric role', { workspace: ACCESS.workspace, role: 1 }],
    ['a body without a workspace', { role: 'editor' }],
    ['a workspace that is not an object', { workspace: 'w1', role: 'editor' }],
    ['a workspace with no id', { workspace: { name: 'T', status: 'active' }, role: 'editor' }],
    ['a workspace with no name', { workspace: { id: 'w1', status: 'active' }, role: 'editor' }],
    ['a workspace with no status', { workspace: { id: 'w1', name: 'T' }, role: 'editor' }],
    [
      'a workspace with an unknown status',
      { ...ACCESS, workspace: { ...ACCESS.workspace, status: 'weird' } }
    ],
    [
      'a workspace with no createdAt',
      { ...ACCESS, workspace: { ...ACCESS.workspace, createdAt: undefined } }
    ],
    [
      'a workspace with a numeric createdAt',
      { ...ACCESS, workspace: { ...ACCESS.workspace, createdAt: 5 } }
    ],
    [
      'a workspace with no deletionScheduledAt',
      { ...ACCESS, workspace: { ...ACCESS.workspace, deletionScheduledAt: undefined } }
    ],
    [
      'a workspace with a numeric deletionScheduledAt',
      { ...ACCESS, workspace: { ...ACCESS.workspace, deletionScheduledAt: 5 } }
    ],
    ['a body whose workspace is null', { role: 'editor', workspace: null }],
    ['a body whose workspace is a number', { role: 'editor', workspace: 5 }],
    ['a workspace with a numeric id', { ...ACCESS, workspace: { ...ACCESS.workspace, id: 5 } }],
    [
      'a workspace with only the id missing',
      { ...ACCESS, workspace: { ...ACCESS.workspace, id: undefined } }
    ],
    ['a workspace with a numeric name', { ...ACCESS, workspace: { ...ACCESS.workspace, name: 5 } }],
    [
      'a workspace with only the name missing',
      { ...ACCESS, workspace: { ...ACCESS.workspace, name: undefined } }
    ],
    [
      'a workspace with a numeric status',
      { ...ACCESS, workspace: { ...ACCESS.workspace, status: 5 } }
    ],
    [
      'a workspace whose deletionScheduledAt is an object',
      { ...ACCESS, workspace: { ...ACCESS.workspace, deletionScheduledAt: {} } }
    ]
  ])('throws, rather than answering, for %s', async (_name, body) => {
    const { read } = build(() => reply(200, body))

    await expect(read('w1')).rejects.toMatchObject({
      name: 'AuthClientError',
      message: 'Workspace access answer has an unexpected shape',
      status: 200
    })
  })

  it.each([
    ['an empty id', ''],
    ['a number', 5],
    ['undefined', undefined],
    ['a dot segment', '.'],
    ['a dot-dot segment', '..']
  ])('answers null and asks nothing for %s', async (_name, id) => {
    const { read, send } = build()

    await expect(Reflect.apply(read, undefined, [id])).resolves.toBeNull()

    expect(send).not.toHaveBeenCalled()
  })

  it('uses the global fetch when none is given', async () => {
    jest.mocked(cookies).mockResolvedValue(cookieJar(''))
    const global = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(() => Promise.resolve(reply(200)))
    try {
      const read = createWorkspaceAccessReader({ apiBase: 'https://api.example.test' })

      await expect(read('w1')).resolves.toEqual(ACCESS)
      expect(global).toHaveBeenCalledTimes(1)
    } finally {
      global.mockRestore()
    }
  })

  it('shares one upstream call between reads of the same workspace in a request', async () => {
    const { read, send } = build()

    await Promise.all([read('w1'), read('w1'), read('w1')])
    await read('w2')

    expect(send).toHaveBeenCalledTimes(2)
  })

  it('refuses a base that is not an absolute http(s) URL, when the reader is created', () => {
    expect(() => createWorkspaceAccessReader({ apiBase: '/api' })).toThrow(
      'createWorkspaceAccessReader: apiBase "/api" must be an absolute URL'
    )
    expect(() => createWorkspaceAccessReader({ apiBase: '' })).toThrow('non-empty string')
  })

  describe('the timeout', () => {
    it('abandons a request that outlasts it', async () => {
      jest.mocked(cookies).mockResolvedValue(cookieJar(''))
      const hang = (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
        })
      const read = createWorkspaceAccessReader({
        apiBase: 'https://api.example.test',
        timeoutMs: 5,
        fetch: hang
      })

      await expect(read('w1')).rejects.toMatchObject({ name: 'TimeoutError' })
    })

    it.each([
      [undefined, 5000],
      [250, 250]
    ])('uses %s as the setting, so the limit is %i ms', async (timeoutMs, expected) => {
      jest.mocked(cookies).mockResolvedValue(cookieJar(''))
      const timeout = jest.spyOn(AbortSignal, 'timeout')
      const read = createWorkspaceAccessReader({
        apiBase: 'https://api.example.test',
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
        fetch: () => Promise.resolve(reply(200))
      })

      await read('w1')

      expect(timeout).toHaveBeenCalledWith(expected)
      timeout.mockRestore()
    })

    // A timer takes at most a signed 32-bit delay; a larger one, NaN and Infinity give a 1 ms
    // deadline or a RangeError on the first read, so the reader refuses them when it is created.
    it.each([
      ['2^31', 2_147_483_648],
      ['NaN', Number.NaN],
      ['0', 0],
      ['a negative number', -1],
      ['Infinity', Number.POSITIVE_INFINITY],
      ['a fraction', 1.5]
    ])('refuses %s when the reader is created', (_label, timeoutMs) => {
      expect(() =>
        createWorkspaceAccessReader({ apiBase: 'https://api.example.test', timeoutMs })
      ).toThrow(
        'createWorkspaceAccessReader: timeoutMs must be a whole number of milliseconds from 1 to 2147483647.'
      )
    })

    it('accepts the largest delay a timer honors and passes it to the deadline unchanged', async () => {
      jest.mocked(cookies).mockResolvedValue(cookieJar(''))
      const timeout = jest.spyOn(AbortSignal, 'timeout')
      const read = createWorkspaceAccessReader({
        apiBase: 'https://api.example.test',
        timeoutMs: 2_147_483_647,
        fetch: () => Promise.resolve(reply(200))
      })

      await read('w1')

      expect(timeout).toHaveBeenCalledWith(2_147_483_647)
      timeout.mockRestore()
    })
  })
})
