/**
 * @fileoverview The locked page of the silent-refresh route: what is served, to whom, and what the
 * served script does when it runs. The script is executed (as served, and minified), not read.
 */

import vm from 'node:vm'

import { transformSync } from 'esbuild'

import { refreshLockName } from '../../client/refreshLock'
import { createSilentRefreshHandler } from '..'
import { LOCK_SCRIPT } from '../internal/refreshLockPage'
import { makeMockRequest } from './_testHelpers'

const BASE = {
  apiBase: 'https://api.example.com',
  loginPath: '/login',
  cookieNames: { access: 'access_token', refresh: 'refresh_token', hasSession: 'has_session' }
} as const

const NAV = {
  'sec-fetch-site': 'same-origin',
  'sec-fetch-dest': 'document',
  'sec-fetch-mode': 'navigate'
}

const URL_BASE = 'https://app.example.com/api/auth/silent-refresh'

function call(
  handler: ReturnType<typeof createSilentRefreshHandler>,
  query: string,
  headers: Record<string, string> = NAV
): ReturnType<typeof handler> {
  return handler(makeMockRequest({ method: 'GET', url: `${URL_BASE}${query}`, headers }) as never)
}

describe('locked page — what the route answers', () => {
  const on = createSilentRefreshHandler({ ...BASE, serializeTabRefresh: true })
  const off = createSilentRefreshHandler({ ...BASE })

  it('keeps today’s redirect for every request when the option is off', async () => {
    const withOption = createSilentRefreshHandler({ ...BASE, serializeTabRefresh: false })
    for (const handler of [off, withOption]) {
      const res = await call(handler, '?redirect=/dashboard&script=refresh-lock&plain=1')
      expect(res.status).toBe(307)
      expect(res.headers.get('content-type')).toBeNull()
      expect(res.headers.get('location')).toMatch(/^\/login\?reason=expired$/)
    }
  })

  it('serves an HTML page only for a document navigation', async () => {
    const res = await call(on, '?redirect=/dashboard')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(res.headers.get('cache-control')).toBe('no-store, no-cache')
    const html = await res.text()
    expect(html).toContain('data-destination="/dashboard"')
    expect(html).toContain('data-endpoint="/api/auth/client-refresh"')
    expect(html).toContain('<script src="?script=refresh-lock"')
  })

  it.each([
    ['a subresource fetch', { ...NAV, 'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors' }],
    ['an iframe', { ...NAV, 'sec-fetch-dest': 'iframe' }],
    ['a non-navigate document request', { ...NAV, 'sec-fetch-mode': 'same-origin' }],
    ['no fetch metadata at all', { 'sec-fetch-site': 'same-origin' }],
    ['no headers', {}]
  ])('keeps the redirect for %s', async (_name, headers) => {
    const res = await call(on, '?redirect=/dashboard', headers)
    expect(res.status).toBe(307)
    expect(res.headers.get('content-type')).toBeNull()
  })

  it('goes straight to the plain handler when the request carries the plain marker', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('down'))
    try {
      const res = await call(on, '?redirect=/dashboard&plain=1')
      expect(res.status).toBe(307)
      expect(res.headers.get('location')).toBe('/login?reason=expired')
      expect(fetchSpy).toHaveBeenCalledTimes(1)
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it('refuses a cross-site caller before it serves a page or a script', async () => {
    for (const query of ['?redirect=/dashboard', '?script=refresh-lock']) {
      const res = await call(on, query, { ...NAV, 'sec-fetch-site': 'cross-site' })
      expect(res.status).toBe(307)
      expect(res.headers.get('location')).toBe('/login?reason=expired')
      expect(res.headers.getSetCookie()).toEqual([])
    }
  })

  it('serves the script from the same route under a fixed query value', async () => {
    const res = await call(on, '?script=refresh-lock', {
      'sec-fetch-site': 'same-origin',
      'sec-fetch-dest': 'script',
      'sec-fetch-mode': 'no-cors'
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(await res.text()).toBe(LOCK_SCRIPT)
  })

  it('does not serve the script for any other value', async () => {
    const res = await call(on, '?script=other&redirect=/dashboard', {
      ...NAV,
      'sec-fetch-dest': 'script'
    })
    expect(res.status).toBe(307)
  })

  it.each([
    ['javascript:', 'javascript:alert(1)'],
    ['a protocol-relative URL', '//evil.example/x'],
    ['a backslash form', '/\\evil.example'],
    ['an encoded CR/LF', '/a%0d%0aSet-Cookie:x=1'],
    ['a raw CR/LF', '/a\r\nSet-Cookie: x=1'],
    ['a quote and a tag', '/a"><script>alert(1)</script>'],
    ['a single quote', "/a'onload='alert(1)"]
  ])('never puts %s into the markup unescaped', async (_name, destination) => {
    const res = await call(on, `?redirect=${encodeURIComponent(destination)}`)
    const html = await res.text()
    expect(html).not.toMatch(/javascript:alert/)
    expect(html).not.toContain('<script>alert')
    // The destination is either a safe same-origin path or the login page.
    const destAttr = /data-destination="([^"]*)"/.exec(html)
    expect(destAttr?.[1]).toMatch(/^[^"'<>\r\n]*$/)
    expect(destAttr?.[1]?.startsWith('/')).toBe(true)
    expect(destAttr?.[1]?.startsWith('//')).toBe(false)
    expect(html).not.toMatch(/[\r\n]Set-Cookie/i)
  })

  it('rejects an unsafe clientRefreshPath when the handler is built', () => {
    for (const clientRefreshPath of ['//evil', 'api/x', '/a\\b']) {
      expect(() =>
        createSilentRefreshHandler({ ...BASE, serializeTabRefresh: true, clientRefreshPath })
      ).toThrow(/clientRefreshPath/)
    }
  })

  it('does not read clientRefreshPath while the option is off', () => {
    expect(() => createSilentRefreshHandler({ ...BASE, clientRefreshPath: '//evil' })).not.toThrow()
  })
})

// ---------------------------------------------------------------------------------------------
// Executing the script
// ---------------------------------------------------------------------------------------------

interface Tab {
  readonly replaced: string[]
  readonly requested: string[]
  run(): void
}

/** One origin: the Web Locks and the localStorage every tab of it shares. */
class Origin {
  readonly storage = new Map<string, string>()
  storageThrows = false
  private readonly held = new Map<string, Promise<void>>()
  refreshStatus = 200
  refreshes = 0
  refreshDelay = 0

  readonly locks = {
    request: async (
      name: string,
      options: { signal: AbortSignal },
      callback: () => Promise<unknown>
    ): Promise<unknown> => {
      const previous = this.held.get(name) ?? Promise.resolve()
      let release!: () => void
      const mine = new Promise<void>((resolve) => (release = resolve))
      this.held.set(
        name,
        previous.then(() => mine)
      )
      await new Promise<void>((resolve, reject) => {
        const abort = (): void =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        if (options.signal.aborted) return abort()
        options.signal.addEventListener('abort', abort, { once: true })
        void previous.then(() => {
          options.signal.removeEventListener('abort', abort)
          resolve()
        })
      }).catch((err: unknown) => {
        release()
        throw err
      })
      try {
        return await callback()
      } finally {
        release()
      }
    }
  }

  readonly names: string[] = []

  tab(options: {
    baseURI?: string | undefined
    endpoint?: string
    destination?: string
    script?: string
  }): Tab {
    const replaced: string[] = []
    const requested: string[] = []
    const attrs: Record<string, string> = {
      'data-destination': options.destination ?? '/dashboard',
      'data-endpoint': options.endpoint ?? '/api/auth/client-refresh'
    }
    const location = {
      origin: 'https://app.example.com',
      pathname: '/api/auth/silent-refresh',
      replace: (url: string): void => void replaced.push(url)
    }
    const locks = {
      request: (name: string, opts: { signal: AbortSignal }, cb: () => Promise<unknown>) => {
        this.names.push(name)
        return this.locks.request(name, opts, cb)
      }
    }
    const context = vm.createContext({
      document: {
        currentScript: { getAttribute: (n: string) => attrs[n] ?? null },
        baseURI: options.baseURI ?? 'https://app.example.com/api/auth/silent-refresh?redirect=/x'
      },
      navigator: { locks },
      location,
      localStorage: {
        getItem: (k: string) => {
          if (this.storageThrows) throw new Error('denied')
          return this.storage.get(k) ?? null
        },
        setItem: (k: string, v: string) => {
          if (this.storageThrows) throw new Error('denied')
          this.storage.set(k, v)
        }
      },
      fetch: async (url: string, init: { signal: AbortSignal }) => {
        requested.push(url)
        this.refreshes += 1
        await new Promise<void>((resolve, reject) => {
          init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
          setTimeout(resolve, this.refreshDelay)
        })
        return { ok: this.refreshStatus >= 200 && this.refreshStatus < 300 }
      },
      URL,
      AbortController,
      Number,
      Date,
      encodeURIComponent,
      setTimeout: (...args: Parameters<typeof setTimeout>) => globalThis.setTimeout(...args),
      clearTimeout: (...args: Parameters<typeof clearTimeout>) => globalThis.clearTimeout(...args)
    })
    return {
      replaced,
      requested,
      run: () => void vm.runInContext(options.script ?? LOCK_SCRIPT, context)
    }
  }
}

const minified = transformSync(LOCK_SCRIPT, { minify: true }).code

const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 15))
}

describe.each([
  ['as served', LOCK_SCRIPT],
  ['minified', minified]
])('the served script, %s', (_label, script) => {
  it.each([
    ['a relative endpoint', '/api/auth/client-refresh', 'https://app.example.com/page'],
    ['an absolute endpoint', 'https://app.example.com/api/auth/client-refresh', undefined],
    ['an endpoint with a query', '/rpc?op=refresh', undefined],
    ['a page with a base href', '/api/auth/client-refresh', 'https://app.example.com/sub/dir/page']
  ])('requests the lock the client names for %s', async (_name, endpoint, baseURI) => {
    const origin = new Origin()
    // The script accepts a same-origin path only, so the absolute form is compared through the
    // path the client would resolve it to; the name must still be the one `refreshLockName` gives.
    const pathEndpoint = endpoint.startsWith('http') ? new URL(endpoint).pathname : endpoint
    const tab = origin.tab({ endpoint: pathEndpoint, baseURI, script })
    tab.run()
    await settle()

    const globals = globalThis as unknown as { document?: unknown; location?: unknown }
    const saved = { document: globals.document, location: globals.location }
    globals.document = { baseURI: baseURI ?? 'https://app.example.com/api/auth/silent-refresh' }
    globals.location = { href: 'https://app.example.com/api/auth/silent-refresh' }
    try {
      expect(origin.names).toEqual([refreshLockName(endpoint)])
    } finally {
      globals.document = saved.document
      globals.location = saved.location
    }
  })

  it('refreshes under the lock and then leaves for the destination', async () => {
    const origin = new Origin()
    const tab = origin.tab({ script })
    tab.run()
    await settle()
    expect(tab.requested).toEqual(['/api/auth/client-refresh'])
    expect(tab.replaced).toEqual(['/dashboard'])
    expect(Number(origin.storage.get('@bymax-one/nest-auth:refreshed'))).toBeGreaterThan(0)
  })

  it('lets the second tab skip only when the first succeeded after the second started', async () => {
    const origin = new Origin()
    origin.refreshDelay = 5
    const first = origin.tab({ script })
    const second = origin.tab({ script })
    first.run()
    await new Promise((resolve) => setTimeout(resolve, 2))
    second.run()
    await new Promise((resolve) => setTimeout(resolve, 30))
    await settle()
    expect(origin.refreshes).toBe(1)
    expect(first.replaced).toEqual(['/dashboard'])
    expect(second.replaced).toEqual(['/dashboard'])
  })

  it('does not skip after a failed refresh in the first tab', async () => {
    const origin = new Origin()
    origin.refreshStatus = 401
    origin.refreshDelay = 5
    const first = origin.tab({ script })
    const second = origin.tab({ script })
    first.run()
    await new Promise((resolve) => setTimeout(resolve, 2))
    second.run()
    await new Promise((resolve) => setTimeout(resolve, 40))
    await settle()
    expect(origin.refreshes).toBe(2)
    expect(origin.storage.has('@bymax-one/nest-auth:refreshed')).toBe(false)
    const plain = '/api/auth/silent-refresh?plain=1&redirect=%2Fdashboard'
    expect(first.replaced).toEqual([plain])
    expect(second.replaced).toEqual([plain])
  })

  it.each([
    ['from before the page started', () => Date.now() - 60_000],
    ['from the future', () => Date.now() + 60_000],
    ['not a number', () => Number.NaN]
  ])('refreshes when the stored time is %s', async (_name, time) => {
    const origin = new Origin()
    origin.storage.set('@bymax-one/nest-auth:refreshed', String(time()))
    const tab = origin.tab({ script })
    tab.run()
    await settle()
    expect(origin.refreshes).toBe(1)
    expect(tab.replaced).toEqual(['/dashboard'])
  })

  it('refreshes normally when localStorage throws', async () => {
    const origin = new Origin()
    origin.storageThrows = true
    const tab = origin.tab({ script })
    tab.run()
    await settle()
    expect(origin.refreshes).toBe(1)
    expect(tab.replaced).toEqual(['/dashboard'])
  })

  it('always refreshes on a page that comes back from the proxy after a skip', async () => {
    const origin = new Origin()
    origin.tab({ script }).run()
    await settle()
    await new Promise((resolve) => setTimeout(resolve, 3))
    const returned = origin.tab({ script })
    returned.run()
    await settle()
    expect(origin.refreshes).toBe(2)
  })

  it.each([
    ['javascript:', 'javascript:alert(1)'],
    ['//', '//evil.example'],
    ['a backslash', '/\\evil.example'],
    ['an encoded-looking CR/LF decoded', '/a\r\nx'],
    ['a relative path', 'dashboard']
  ])('goes to the plain route and never navigates to %s', async (_name, destination) => {
    const origin = new Origin()
    const tab = origin.tab({ script, destination })
    tab.run()
    await settle()
    expect(origin.refreshes).toBe(0)
    expect(tab.replaced).toEqual(['/api/auth/silent-refresh?plain=1&redirect=%2F'])
  })

  it('goes to the plain route when Web Locks are missing', async () => {
    const origin = new Origin()
    const bare = origin.tab({ script: script.replace(/navigator\.locks/g, 'navigator.nolocks') })
    bare.run()
    await settle()
    expect(origin.refreshes).toBe(0)
    expect(bare.replaced).toEqual(['/api/auth/silent-refresh?plain=1&redirect=%2Fdashboard'])
  })
})

describe('the served script — bounds', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it('leaves for the plain route once when the lock wait runs out', async () => {
    const origin = new Origin()
    origin.refreshDelay = 60_000
    const holder = origin.tab({})
    const waiter = origin.tab({})
    holder.run()
    await jest.advanceTimersByTimeAsync(10)
    waiter.run()
    await jest.advanceTimersByTimeAsync(4001)
    expect(waiter.replaced).toEqual(['/api/auth/silent-refresh?plain=1&redirect=%2Fdashboard'])
    await jest.advanceTimersByTimeAsync(60_000)
    expect(waiter.replaced).toHaveLength(1)
  })

  it('leaves for the plain route once when the request runs out', async () => {
    const origin = new Origin()
    origin.refreshDelay = 60_000
    const tab = origin.tab({})
    tab.run()
    await jest.advanceTimersByTimeAsync(6001)
    expect(tab.replaced).toEqual(['/api/auth/silent-refresh?plain=1&redirect=%2Fdashboard'])
    expect(origin.storage.has('@bymax-one/nest-auth:refreshed')).toBe(false)
  })

  it('has a page deadline longer than the lock wait and the request together', async () => {
    const html = await (
      await call(createSilentRefreshHandler({ ...BASE, serializeTabRefresh: true }), '?redirect=/d')
    ).text()
    const seconds = Number(
      /http-equiv="refresh" content="(\d+);url=/.exec(
        html.replace(/<noscript>.*?<\/noscript>/, '')
      )?.[1]
    )
    expect(seconds * 1000).toBeGreaterThan(4000 + 6000)
  })
})
