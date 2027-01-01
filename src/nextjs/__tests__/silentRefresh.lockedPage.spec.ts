/**
 * @fileoverview The locked page of the silent-refresh route: what is served, to whom, and what the
 * served script does when it runs. The script is executed (as served, and minified), not read.
 */

import { transformSync } from 'esbuild'

import { refreshLockName } from '../../client/refreshLock'
import { createSilentRefreshHandler } from '..'
import { LOCK_SCRIPT, PAGE_TITLE } from '../internal/refreshLockPage'
import { DEADLINE_MS, ENGINES, Origin } from './_lockHarness'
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
  // Built in a hook, not in the describe body: a handler that throws on construction must fail
  // the tests that use it rather than the collection of the whole file.
  let on: ReturnType<typeof createSilentRefreshHandler>
  let off: ReturnType<typeof createSilentRefreshHandler>
  beforeAll(() => {
    on = createSilentRefreshHandler({ ...BASE, serializeTabRefresh: { graceWindowSeconds: 30 } })
    off = createSilentRefreshHandler({ ...BASE })
  })

  it('answers every request with the plain redirect when the option is off', async () => {
    const res = await call(off, '?redirect=/dashboard&script=refresh-lock&plain=1')
    expect(res.status).toBe(307)
    expect(res.headers.get('content-type')).toBeNull()
    expect(res.headers.get('location')).toMatch(/^\/login\?reason=expired$/)
  })

  it('serves an HTML page only for a document navigation', async () => {
    const res = await call(on, '?redirect=/dashboard')
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(res.headers.get('cache-control')).toBe('no-store, no-cache')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    const html = await res.text()
    expect(html).toContain('data-destination="/dashboard"')
    expect(html).toContain('data-endpoint="/api/auth/client-refresh"')
    expect(html).toContain('data-grace="30"')
    expect(html).toContain('<script async src="?script=refresh-lock"')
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
    expect(res.headers.get('cache-control')).toBe('no-cache')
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
        createSilentRefreshHandler({
          ...BASE,
          serializeTabRefresh: { graceWindowSeconds: 30 },
          clientRefreshPath
        })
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

/** The skip record of the default refresh endpoint: the key follows the lock name. */
const SKIP_KEY = '@bymax-one/nest-auth:refreshed:https://app.example.com/api/auth/client-refresh'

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
    [
      'an absolute endpoint (its path form)',
      'https://app.example.com/api/auth/client-refresh',
      undefined
    ],
    ['an endpoint with a query', '/rpc?op=refresh', undefined],
    [
      'a page whose base href is another origin',
      '/api/auth/client-refresh',
      'https://cdn.example.com/sub/dir/page'
    ]
  ])('requests the lock the client names for %s', async (_name, endpoint, baseURI) => {
    const origin = new Origin()
    // The script takes a same-origin path only, so the absolute form is given to it as the path
    // the client resolves it to, and the name must be the one `refreshLockName` gives for the
    // absolute form.
    const pathEndpoint = endpoint.startsWith('http') ? new URL(endpoint).pathname : endpoint
    const tab = origin.tab({ endpoint: pathEndpoint, baseURI, script })
    tab.run()
    await settle()

    const saved = ['document', 'location'].map(
      (key) => [key, Reflect.get(globalThis, key)] as const
    )
    Reflect.set(globalThis, 'document', {
      baseURI: baseURI ?? 'https://app.example.com/api/auth/silent-refresh'
    })
    Reflect.set(globalThis, 'location', { href: 'https://app.example.com/api/auth/silent-refresh' })
    try {
      expect(origin.names).toEqual([refreshLockName(endpoint)])
    } finally {
      saved.forEach(([key, value]) => Reflect.set(globalThis, key, value))
    }
  })

  it('refreshes under the lock and then leaves for the destination', async () => {
    const origin = new Origin()
    const tab = origin.tab({ script })
    tab.run()
    await settle()
    expect(tab.requested).toEqual(['/api/auth/client-refresh'])
    expect(tab.replaced).toEqual(['/dashboard'])
    expect(origin.storage.get(SKIP_KEY)).toMatch(/^\S+ [1-9]\d*$/)
  })

  describe('with the clock under the test', () => {
    beforeEach(() => jest.useFakeTimers())
    afterEach(() => jest.useRealTimers())

    it('lets the second tab skip only when the first succeeded after the second started', async () => {
      const origin = new Origin()
      origin.refreshDelay = 5
      const first = origin.tab({ script })
      const second = origin.tab({ script })
      first.run()
      await jest.advanceTimersByTimeAsync(2)
      second.run()
      await jest.advanceTimersByTimeAsync(30)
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
      await jest.advanceTimersByTimeAsync(2)
      second.run()
      await jest.advanceTimersByTimeAsync(40)
      expect(origin.refreshes).toBe(2)
      expect(origin.storage.has(SKIP_KEY)).toBe(false)
      const plain = '/api/auth/silent-refresh?plain=1&redirect=%2Fdashboard'
      expect(first.replaced).toEqual([plain])
      expect(second.replaced).toEqual([plain])
    })

    it('always refreshes on a page that comes back from the proxy after a tab skipped', async () => {
      const origin = new Origin()
      origin.refreshDelay = 5
      const first = origin.tab({ script })
      const skipper = origin.tab({ script })
      first.run()
      await jest.advanceTimersByTimeAsync(2)
      skipper.run()
      await jest.advanceTimersByTimeAsync(30)
      expect(origin.refreshes).toBe(1)
      expect(skipper.replaced).toEqual(['/dashboard'])

      const returned = origin.tab({ script })
      returned.run()
      await jest.advanceTimersByTimeAsync(30)
      expect(origin.refreshes).toBe(2)
      expect(returned.replaced).toEqual(['/dashboard'])
    })

    it('keeps a separate skip record for each refresh endpoint of one origin', async () => {
      const origin = new Origin()
      origin.refreshDelay = 5
      const first = origin.tab({ script, endpoint: '/api/auth/client-refresh' })
      const other = origin.tab({ script, endpoint: '/other/refresh' })
      first.run()
      await jest.advanceTimersByTimeAsync(2)
      other.run()
      await jest.advanceTimersByTimeAsync(30)
      expect(origin.refreshes).toBe(2)
      expect([...origin.storage.keys()].sort()).toEqual([
        '@bymax-one/nest-auth:refreshed:https://app.example.com/api/auth/client-refresh',
        '@bymax-one/nest-auth:refreshed:https://app.example.com/other/refresh'
      ])
    })
  })

  it.each([
    ['from before the page started', () => Date.now() - 60_000],
    ['from the future', () => Date.now() + 60_000],
    ['not a number', () => Number.NaN]
  ])('refreshes when the stored time is %s', async (_name, time) => {
    const origin = new Origin()
    origin.storage.set(SKIP_KEY, String(time()))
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

  it('does not let a refresh redirected by a middleware count as a success', async () => {
    const origin = new Origin()
    origin.redirectsToLogin = true
    const tab = origin.tab({ script })
    tab.run()
    await settle()
    expect(origin.redirectModes).toEqual(['error'])
    expect([...origin.storage.keys()]).toEqual([
      '@bymax-one/nest-auth:hedged:https://app.example.com/api/auth/client-refresh'
    ])
    expect(tab.replaced).toEqual(['/api/auth/silent-refresh?plain=1&redirect=%2Fdashboard'])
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
  const PLAIN = '/api/auth/silent-refresh?plain=1&redirect=%2Fdashboard'
  const LOCK = '@bymax-one/nest-auth:refresh:https://app.example.com/api/auth/client-refresh'
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it.each(ENGINES)(
    'never aborts the refresh it started, however slow it is (%s)',
    async (engine) => {
      const origin = new Origin()
      origin.refreshDelay = 65_000
      const tab = origin.tab({ engine })
      tab.run()
      await jest.advanceTimersByTimeAsync(64_000)
      expect(tab.replaced).toEqual([])
      expect(origin.fetchSignals).toEqual([undefined])
      await jest.advanceTimersByTimeAsync(1_100)
      expect(tab.replaced).toEqual(['/dashboard'])
      expect(origin.refreshes).toBe(1)
      expect(origin.aborted).toBe(0)
      expect(origin.storage.size).toBe(1)
    }
  )

  it.each(ENGINES.flatMap((engine) => [50_000, 70_000].map((delay) => [engine, delay] as const)))(
    'presents nothing from a waiter (%s) while a refresh takes %i ms, then skips',
    async (engine, delay) => {
      const origin = new Origin()
      origin.refreshDelay = delay
      const holder = origin.tab({ engine })
      const waiter = origin.tab({ engine })
      holder.run()
      waiter.run()
      await jest.advanceTimersByTimeAsync(delay - 1_000)
      expect(waiter.requested).toEqual([])
      expect(waiter.replaced).toEqual([])
      await jest.advanceTimersByTimeAsync(2_000)
      expect(origin.refreshes).toBe(1)
      expect(origin.aborted).toBe(0)
      expect(waiter.requested).toEqual([])
      expect(waiter.replaced).toEqual(['/dashboard'])
      expect(holder.replaced).toEqual(['/dashboard'])
    }
  )

  it.each(ENGINES)(
    'keeps a waiter on the page while a refresh never answers, and presents nothing (%s)',
    async (engine) => {
      const origin = new Origin()
      origin.refreshDelay = 10 ** 9
      const holder = origin.tab({ engine })
      const waiter = origin.tab({ engine })
      holder.run()
      waiter.run()
      await jest.advanceTimersByTimeAsync(10 * DEADLINE_MS)
      expect(origin.refreshes).toBe(1)
      expect(waiter.requested).toEqual([])
      expect([holder.replaced, waiter.replaced]).toEqual([[], []])
    }
  )

  it.each(ENGINES)(
    'cancels the page deadline before the lock is requested, so a slow refresh is not cut off (%s)',
    async (engine) => {
      const origin = new Origin()
      origin.hold(LOCK)
      const tab = origin.tab({ engine })
      tab.run()
      await jest.advanceTimersByTimeAsync(DEADLINE_MS * 2)
      expect(tab.replaced).toEqual([])
      expect(origin.names).toEqual([LOCK])
    }
  )

  it.each([
    ['chromium', ['window.stop();']],
    ['webkit', ['document.open();']],
    ['firefox', ['window.stop();', 'document.open();']]
  ] as const)(
    'cuts the refresh off at the page deadline when the script of %s lacks %j',
    async (engine, removed) => {
      const source = removed.reduce((text, call) => text.replace(`  ${call}\n`, ''), LOCK_SCRIPT)
      expect(source).not.toBe(LOCK_SCRIPT)
      const origin = new Origin()
      origin.refreshDelay = 65_000
      const tab = origin.tab({ engine, script: source })
      tab.run()
      await jest.advanceTimersByTimeAsync(DEADLINE_MS + 1_000)
      expect(origin.aborted).toBe(1)
      expect(tab.replaced).toEqual([PLAIN])
    }
  )

  it('sets the title again after the document is reopened', async () => {
    const html = await (
      await call(
        createSilentRefreshHandler({ ...BASE, serializeTabRefresh: { graceWindowSeconds: 30 } }),
        '?redirect=/d'
      )
    ).text()
    const pageTitle = /<title>(.*?)<\/title>/.exec(html)?.[1]
    expect(pageTitle).toBe(PAGE_TITLE)
    const tab = new Origin().tab({})
    tab.run()
    expect(tab.title()).toBe(pageTitle)
  })

  it.each([1, 7000, 20_000])(
    'presents the cookie once for two tabs when the refresh takes %i ms',
    async (delay) => {
      const origin = new Origin()
      origin.refreshDelay = delay
      const tabs = [origin.tab({}), origin.tab({})]
      tabs.forEach((tab) => tab.run())
      await jest.advanceTimersByTimeAsync(delay + 200)
      expect(origin.refreshes).toBe(1)
      expect(tabs.map((tab) => tab.replaced)).toEqual([['/dashboard'], ['/dashboard']])
    }
  )

  it('serves three tabs with one refresh when the refresh takes seven seconds', async () => {
    const origin = new Origin()
    origin.refreshDelay = 7000
    const tabs = [origin.tab({}), origin.tab({}), origin.tab({})]
    tabs.forEach((tab) => tab.run())
    await jest.advanceTimersByTimeAsync(7300)
    expect(origin.refreshes).toBe(1)
    expect(tabs.map((tab) => tab.replaced)).toEqual([
      ['/dashboard'],
      ['/dashboard'],
      ['/dashboard']
    ])
  })

  it('carries the fragment to the destination and to the plain route', async () => {
    const origin = new Origin()
    const tab = origin.tab({ hash: '#section-3' })
    tab.run()
    await jest.advanceTimersByTimeAsync(100)
    expect(tab.replaced).toEqual(['/dashboard#section-3'])
    const own = new Origin()
    const withHash = own.tab({ hash: '#a', destination: '/d#b' })
    withHash.run()
    await jest.advanceTimersByTimeAsync(100)
    expect(withHash.replaced).toEqual(['/d#b'])
    const refused = new Origin()
    refused.refreshStatus = 401
    const plain = refused.tab({ hash: '#section-3' })
    plain.run()
    await jest.advanceTimersByTimeAsync(100)
    expect(plain.replaced).toEqual([`${PLAIN}#section-3`])
  })

  it('lets the next tab refresh once a tab that never navigates has held the lock for a minute', async () => {
    const origin = new Origin()
    origin.refreshStatus = 401
    const first = origin.tab({ navigationMs: 10 ** 9 })
    first.run()
    await jest.advanceTimersByTimeAsync(20_000)
    const second = origin.tab({ navigationMs: 10 ** 9 })
    second.run()
    await jest.advanceTimersByTimeAsync(39_000)
    expect(origin.refreshes).toBe(1)
    await jest.advanceTimersByTimeAsync(1_500)
    expect(origin.refreshes).toBe(2)
  })

  it('keeps the lock after a refused refresh until the tab has navigated away', async () => {
    const origin = new Origin()
    origin.refreshStatus = 401
    origin.refreshDelay = 100
    const tabs = [
      origin.tab({ navigationMs: 1000 }),
      origin.tab({ navigationMs: 1000 }),
      origin.tab({ navigationMs: 1000 })
    ]
    tabs.forEach((tab) => tab.run())
    await jest.advanceTimersByTimeAsync(500)
    expect(tabs[0]?.replaced).toEqual([PLAIN])
    expect(origin.refreshes).toBe(1)
    await jest.advanceTimersByTimeAsync(1000)
    expect(origin.refreshes).toBe(2)
    await jest.advanceTimersByTimeAsync(1200)
    expect(origin.refreshes).toBe(3)
    tabs.forEach((tab) => expect(tab.replaced).toEqual([PLAIN]))
  })

  it('sets the page deadline to a minute for a script that never runs, and loads the script async', async () => {
    const html = await (
      await call(
        createSilentRefreshHandler({ ...BASE, serializeTabRefresh: { graceWindowSeconds: 30 } }),
        '?redirect=/d'
      )
    ).text()
    const seconds = Number(
      /http-equiv="refresh" content="(\d+);url=/.exec(
        html.replace(/<noscript>.*?<\/noscript>/, '')
      )?.[1]
    )
    expect(seconds).toBe(60)
    expect(html).toMatch(/<script async src="\?script=refresh-lock"/)
    expect(html).not.toContain('location.hash')
  })
})
