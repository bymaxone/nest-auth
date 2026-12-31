/**
 * @fileoverview The browser the served refresh-lock script runs against: tabs of one origin that
 * share Web Locks and localStorage (with `storage` events to the other tabs), a refresh endpoint
 * the test scripts, and the page deadline of each engine. Test support only.
 */

import vm from 'node:vm'

import { createClientRefreshHandler } from '../createClientRefreshHandler'
import { LOCK_SCRIPT, PAGE_DEADLINE_SECONDS, PAGE_TITLE } from '../internal/refreshLockPage'
import { makeMockRequest } from './_testHelpers'

/** One document of the origin the served script runs in: what it did, and how a test drives it. */
export interface Tab {
  /** The URL of the first `location.replace`: the navigation that unloads the document. */
  readonly replaced: string[]
  /** Every `location.replace` call the script made, including the ones after the first. */
  readonly replaceCalls: string[]
  readonly requested: string[]
  /** The title the document shows. */
  title(): string
  run(): void
  /** The user closes the tab: its locks go, its timers and listeners stop, its requests are cut. */
  close(): void
}

/** The browser engines whose handling of the page deadline the harness models. */
export type Engine = 'chromium' | 'firefox' | 'webkit'

/**
 * Whether the calls the script made cancel a pending `<meta http-equiv=refresh>`, as measured with
 * a stand-in page with the same markup: Chromium 148 cancels on `window.stop()` only, Firefox 150.0.2
 * on either call, and WebKit 26.4 (Playwright build) on `document.open()` only.
 */
function cancelsDeadline(engine: Engine, calls: readonly string[]): boolean {
  if (engine === 'chromium') return calls.includes('stop')
  if (engine === 'firefox') return calls.includes('stop') || calls.includes('open')
  return calls.includes('open')
}

/** Every engine a spec that depends on the engine runs against. */
export const ENGINES: readonly Engine[] = ['chromium', 'firefox', 'webkit']
/** The time after which the page leaves for the plain route by itself, in milliseconds. */
export const DEADLINE_MS = PAGE_DEADLINE_SECONDS * 1000

/**
 * The page's location. Locks are released when the document unloads: `navigationMs` after the
 * script asks to leave. A replaced document runs nothing more.
 */
function fakeLocation(
  hash: string,
  replaced: string[],
  replaceCalls: string[],
  navigationMs: number
): {
  location: { origin: string; pathname: string; hash: string; replace: (url: string) => void }
  unloaded: Promise<void>
  unload: () => void
} {
  let unload!: () => void
  let navigated = false
  const unloaded = new Promise<void>((resolve) => (unload = resolve))
  const location = {
    origin: 'https://app.example.com',
    pathname: '/api/auth/silent-refresh',
    hash,
    replace: (url: string): void => {
      replaceCalls.push(url)
      if (navigated) return
      navigated = true
      replaced.push(url)
      globalThis.setTimeout(unload, navigationMs)
    }
  }
  return { location, unloaded, unload }
}

/**
 * The page's `<meta http-equiv=refresh>`: it leaves for the plain route when its time is up,
 * cutting off whatever is in flight. `called` clears the timer once the engine would cancel it.
 */
function pageDeadline(engine: Engine): {
  arm: (navigate: () => void) => void
  called: (name: string) => void
} {
  let timer: ReturnType<typeof globalThis.setTimeout> | undefined
  const calls: string[] = []
  return {
    arm: (navigate): void => {
      timer = globalThis.setTimeout(navigate, DEADLINE_MS)
    },
    called: (name): void => {
      calls.push(name)
      if (cancelsDeadline(engine, calls) && timer !== undefined) {
        globalThis.clearTimeout(timer)
        timer = undefined
      }
    }
  }
}

/**
 * The document of a page the script runs in. `open()` empties it: the title, the running
 * script's element and the base URL, so the script must have read the last two before then.
 */
function fakeDocument(
  attrs: Record<string, string>,
  baseURI: string | undefined,
  called: (name: string) => void
): { document: Record<string, unknown>; title: () => string } {
  let title = PAGE_TITLE
  const document: Record<string, unknown> = {
    currentScript: { getAttribute: (n: string) => attrs[n] ?? null },
    baseURI: baseURI ?? 'https://app.example.com/api/auth/silent-refresh?redirect=/x',
    open: (): void => {
      called('open')
      title = ''
      document['currentScript'] = null
      document['baseURI'] = undefined
    },
    close: (): void => called('close')
  }
  Object.defineProperty(document, 'title', {
    get: () => title,
    set: (v: string): void => {
      title = v
    }
  })
  return { document, title: () => title }
}

/** The `data-*` attributes the locked page puts on the script element of a tab. */
function tabAttributes(options: {
  destination?: string
  endpoint?: string
  grace?: number
}): Record<string, string> {
  return {
    'data-destination': options.destination ?? '/dashboard',
    'data-endpoint': options.endpoint ?? '/api/auth/client-refresh',
    'data-grace': String(options.grace ?? 0)
  }
}

/** One origin: the Web Locks and the localStorage every tab of it shares. */
export class Origin {
  readonly storage = new Map<string, string>()
  storageThrows = false
  /** Writes of the keys this accepts throw, as a full quota does; reads still work. */
  failWrite: (key: string) => boolean = () => false
  /** Lock requests this accepts reject, as a browser that refuses the request does. */
  rejectLock: (name: string, tab: number) => boolean = () => false
  /** The names of the rejected lock requests the script handled with `.catch`. */
  readonly caught: string[] = []
  private readonly held = new Map<string, Promise<void>>()
  refreshStatus = 200
  refreshes = 0
  refreshDelay = 0
  /** A middleware that redirects the refresh route to a login page that answers 200. */
  redirectsToLogin = false
  redirectModes: unknown[] = []
  /** The options of each refresh request, as the script passed them. */
  readonly inits: Array<{ method?: unknown; credentials?: unknown; redirect?: unknown }> = []
  /** The `signal` each refresh request was given: none, when the request cannot be aborted. */
  fetchSignals: unknown[] = []
  /** Refresh requests cut off in flight because their document went away. */
  aborted = 0
  /**
   * What the next refresh requests do, in order, then the defaults above. `delay` is how long the
   * answer takes (`Infinity`: it never comes) and `status` its HTTP status; `fails` makes the request reject, as a network error does.
   */
  script: Array<{
    delay: number
    status: number
    /** The page's own request fails with a network error, before any route answers. */
    fails?: boolean
    /** The `Retry-After` the upstream sends; setting it answers through the real route. */
    retryAfter?: string
    /** The route's request to the upstream throws; setting it answers through the real route. */
    upstreamFails?: boolean
  }> = []
  /**
   * Run every refresh through the real client refresh route, with only its upstream faked: `status`
   * is then the upstream's status and the page receives the route's answer.
   */
  viaHandler = false
  /** The status each refresh answer carried when it reached a page, in order. */
  readonly answered: number[] = []
  /**
   * When set, every refresh request of a tab is answered by this instead of the script: a model
   * of the server that sees the request at the moment it arrives.
   */
  exchange: ((tab: number) => Promise<{ ok: boolean; status: number }>) | undefined = undefined
  /** The time of each refresh request, in the order sent, with the tab that sent it. */
  readonly sent: Array<{ at: number; tab: number }> = []
  private readonly listeners = new Map<number, (event: { key: string | null }) => void>()
  /**
   * What a tab still reads for a key whose newer value has not reached it yet, as a second
   * process of the browser can lag behind a write: `null` is an absent value.
   */
  private readonly lagging = new Map<string, string | null>()
  private readonly busy = new Map<string, number>()
  /** The locks some document holds right now, by name: what `query()` lists as `held`. */
  private readonly heldNow = new Map<string, number>()
  private tabs = 0
  /** How long a lock request that finds the lock free waits before it is granted. */
  grantDelay = 0

  readonly locks = {
    request: async (
      name: string,
      options: { ifAvailable?: boolean },
      callback: (lock: object | null) => Promise<unknown> | unknown,
      gone?: Promise<void>
    ): Promise<unknown> => {
      if (options.ifAvailable === true && (this.busy.get(name) ?? 0) > 0) return callback(null)
      this.busy.set(name, (this.busy.get(name) ?? 0) + 1)
      const previous = this.held.get(name) ?? Promise.resolve()
      let release!: () => void
      const mine = new Promise<void>((resolve) => (release = resolve))
      this.held.set(
        name,
        previous.then(() => mine)
      )
      if (options.ifAvailable === true && this.grantDelay > 0) {
        // A request that finds the lock free takes its place in the queue at once and is granted
        // after the delay; a request made meanwhile waits behind it.
        await new Promise<void>((resolve) => globalThis.setTimeout(resolve, this.grantDelay))
      }
      if (gone !== undefined) {
        // A document that goes away while its request is still queued never gets the lock.
        const left = await Promise.race([previous.then(() => false), gone.then(() => true)])
        if (left) {
          this.busy.set(name, (this.busy.get(name) ?? 1) - 1)
          release()
          // The document is gone: nothing it was waiting for ever reaches it.
          return new Promise<never>(() => undefined)
        }
      } else {
        await previous
      }
      this.heldNow.set(name, (this.heldNow.get(name) ?? 0) + 1)
      try {
        return await callback({})
      } finally {
        this.heldNow.set(name, (this.heldNow.get(name) ?? 1) - 1)
        this.busy.set(name, (this.busy.get(name) ?? 1) - 1)
        release()
      }
    }
  }

  /**
   * The lock manager of a page that runs the client code: exclusive requests that an `AbortSignal`
   * cancels while they are queued, and `query()`, which lists only the locks held at that moment.
   */
  clientLocks(): {
    request(
      name: string,
      options: { signal?: AbortSignal },
      callback: () => Promise<unknown> | unknown
    ): Promise<unknown>
    query(): Promise<{ held: Array<{ name: string }> }>
  } {
    return {
      request: (name, options, callback): Promise<unknown> => {
        this.names.push(name)
        const signal = options.signal
        if (signal?.aborted === true)
          return Promise.reject(new DOMException('aborted', 'AbortError'))
        let leave!: () => void
        const gone = new Promise<void>((resolve) => (leave = resolve))
        let started = false
        const asked = this.locks.request(
          name,
          {},
          () => {
            started = true
            return callback()
          },
          gone
        )
        if (signal === undefined) return asked
        return new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => {
            if (started) return
            leave()
            reject(new DOMException('aborted', 'AbortError'))
          })
          asked.then(resolve, reject)
        })
      },
      query: async () => ({
        held: [...this.heldNow].filter(([, count]) => count > 0).map(([name]) => ({ name }))
      })
    }
  }

  /** A write by a document the test does not model, announced to every tab as a `storage` event. */
  writeAnnounced(key: string, value: string): void {
    this.storage.set(key, value)
    for (const listener of this.listeners.values()) queueMicrotask(() => listener({ key }))
  }

  /** From now on `tab` reads the value `key` holds at this moment, whatever is written later. */
  lag(tab: number, key: string): void {
    this.lagging.set(`${tab} ${key}`, this.storage.get(key) ?? null)
  }

  /** The newer value of `key` reaches `tab`, which is told by a `storage` event. */
  catchUp(tab: number, key: string, announce = true): void {
    this.lagging.delete(`${tab} ${key}`)
    const listener = this.listeners.get(tab)
    if (announce && listener) queueMicrotask(() => listener({ key }))
  }

  /** Takes a lock the way a tab that never closes would; the returned function releases it. */
  hold(name: string): () => void {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    void this.locks.request(name, {}, () => gate)
    return release
  }

  readonly names: string[] = []

  /** The Web Locks a tab sees: its lock is released when its document unloads. */
  private locksApi(
    unloaded: Promise<void>,
    tab: number
  ): {
    request(name: string, a: unknown, b?: unknown): Promise<unknown>
  } {
    return {
      request: (name, a, b): Promise<unknown> => {
        this.names.push(name)
        if (this.rejectLock(name, tab)) return this.rejection(name)
        const options = typeof a === 'function' ? {} : (a as { ifAvailable?: boolean })
        const cb = (typeof a === 'function' ? a : b) as (lock: object | null) => unknown
        return this.locks.request(
          name,
          options,
          (lock) => (lock === null ? cb(null) : Promise.race([cb(lock), unloaded])),
          unloaded
        )
      }
    }
  }

  /** A rejected lock request that notes whether the script chained a `.catch` on it. */
  private rejection(name: string): Promise<unknown> {
    const rejected = Promise.reject(new Error('lock'))
    const silence = rejected.catch.bind(rejected)
    const chain = rejected.then.bind(rejected)
    void silence(() => undefined)
    return Object.assign(rejected, {
      catch: (onRejected: (reason: unknown) => unknown): Promise<unknown> => {
        this.caught.push(name)
        return chain(undefined, onRejected)
      }
    })
  }

  private localStorageApi(tab: number): {
    getItem(key: string): string | null
    setItem(key: string, value: string): void
    removeItem(key: string): void
  } {
    const announce = (key: string): void => {
      for (const [id, listener] of this.listeners) {
        if (id !== tab) queueMicrotask(() => listener({ key }))
      }
    }
    return {
      getItem: (k: string): string | null => {
        if (this.storageThrows) throw new Error('denied')
        const seen = `${tab} ${k}`
        if (this.lagging.has(seen)) return this.lagging.get(seen) ?? null
        return this.storage.get(k) ?? null
      },
      setItem: (k: string, v: string): void => {
        if (this.storageThrows || this.failWrite(k)) throw new Error('denied')
        this.storage.set(k, v)
        announce(k)
      },
      removeItem: (k: string): void => {
        if (this.storageThrows) throw new Error('denied')
        this.storage.delete(k)
        announce(k)
      }
    }
  }

  /** The storage listener and the timers of one tab, silent once its document is closed. */
  private pageGlobals(
    id: number,
    closed: { value: boolean }
  ): {
    addEventListener: (type: string, listener: (event: { key: string | null }) => void) => void
    setTimeout: (fn: () => void, ms?: number) => unknown
    clearTimeout: (...args: Parameters<typeof clearTimeout>) => void
  } {
    return {
      addEventListener: (type, listener): void => {
        if (type === 'storage') {
          this.listeners.set(id, (event) => {
            if (!closed.value) listener(event)
          })
        }
      },
      setTimeout: (fn, ms) =>
        globalThis.setTimeout(() => {
          if (!closed.value) fn()
        }, ms),
      clearTimeout: (...args) => globalThis.clearTimeout(...args)
    }
  }

  /** A refresh request: cut off when the document that sent it goes away before it answers. */
  private fetchApi(
    requested: string[],
    unloaded: Promise<void>,
    tab: number
  ): (
    url: string,
    init: { signal?: AbortSignal; redirect?: unknown; method?: unknown; credentials?: unknown }
  ) => Promise<{ ok: boolean; status: number }> {
    return async (
      url: string,
      init: { signal?: AbortSignal; redirect?: unknown; method?: unknown; credentials?: unknown }
    ) => {
      requested.push(url)
      this.refreshes += 1
      this.redirectModes.push(init.redirect)
      this.inits.push({
        method: init.method,
        credentials: init.credentials,
        redirect: init.redirect
      })
      this.fetchSignals.push(init.signal)
      this.sent.push({ at: Date.now(), tab })
      if (this.exchange !== undefined) return this.exchange(tab)
      const step = this.script.shift() ?? { delay: this.refreshDelay, status: this.refreshStatus }
      let answered = false
      let gone = false
      await new Promise<void>((resolve) => {
        if (step.delay !== Infinity) {
          globalThis.setTimeout(() => {
            if (gone) return
            answered = true
            resolve()
          }, step.delay)
        }
        // A document that went away runs nothing more: its request never settles for it.
        void unloaded.then(() => {
          gone = true
          if (answered) return
          this.aborted += 1
        })
      })
      return this.answerOf(step, init.redirect)
    }
  }

  /** What a refresh that was answered looks like to the page that sent it. */
  private async answerOf(
    step: (typeof this.script)[number],
    redirect: unknown
  ): Promise<{ ok: boolean; status: number }> {
    if (this.redirectsToLogin) {
      if (redirect === 'error') throw new TypeError('redirect')
      return { ok: true, status: 200 }
    }
    if (step.fails) throw new TypeError('network')
    if (this.viaHandler || step.upstreamFails || step.retryAfter !== undefined) {
      const response = await this.throughHandler(step)
      this.answered.push(response.status)
      return { ok: response.ok, status: response.status }
    }
    return { ok: step.status >= 200 && step.status < 300, status: step.status }
  }

  /** The answer of the real client refresh route to one refresh, with its upstream faked. */
  private async throughHandler(step: {
    status: number
    retryAfter?: string
    upstreamFails?: boolean
  }): Promise<Response> {
    const spy = jest.spyOn(globalThis, 'fetch' as never)
    if (step.upstreamFails === true)
      spy.mockRejectedValueOnce(new TypeError('fetch failed') as never)
    else {
      const upstream = new Response(null, {
        status: step.status,
        headers: step.retryAfter === undefined ? {} : { 'retry-after': step.retryAfter }
      })
      if (step.status === 200) upstream.headers.append('set-cookie', 'access_token=a; Path=/')
      spy.mockResolvedValueOnce(upstream as never)
    }
    try {
      const handler = createClientRefreshHandler({ apiBase: 'https://api.example.com' })
      return await handler(
        makeMockRequest({
          url: 'https://app.example.com/api/auth/client-refresh',
          method: 'POST'
        }) as never
      )
    } finally {
      spy.mockRestore()
    }
  }

  tab(options: {
    baseURI?: string | undefined
    endpoint?: string
    destination?: string
    script?: string
    navigationMs?: number
    hash?: string
    engine?: Engine
    /** The server's grace window the page was told; 0 (no extra presentation) by default. */
    grace?: number
  }): Tab {
    const id = (this.tabs += 1)
    const replaced: string[] = []
    const replaceCalls: string[] = []
    const requested: string[] = []
    const nav = fakeLocation(options.hash ?? '', replaced, replaceCalls, options.navigationMs ?? 0)
    const { location, unloaded } = nav
    const deadline = pageDeadline(options.engine ?? 'chromium')
    const fake = fakeDocument(tabAttributes(options), options.baseURI, deadline.called)
    const closed = { value: false }
    const context = vm.createContext({
      document: fake.document,
      window: { stop: (): void => deadline.called('stop') },
      navigator: { locks: this.locksApi(unloaded, id) },
      location,
      localStorage: this.localStorageApi(id),
      fetch: this.fetchApi(requested, unloaded, id),
      URL,
      Number,
      Date,
      encodeURIComponent,
      ...this.pageGlobals(id, closed)
    })
    const plainTarget = `${location.pathname}?plain=1&redirect=${encodeURIComponent(options.destination ?? '/dashboard')}`
    return {
      replaced,
      replaceCalls,
      requested,
      title: () => fake.title(),
      close: (): void => {
        closed.value = true
        nav.unload()
      },
      run: (): void => {
        deadline.arm(() => location.replace(plainTarget))
        vm.runInContext(options.script ?? LOCK_SCRIPT, context)
      }
    }
  }
}
