/**
 * A browser of several pages for the refresh specs: one cookie jar, one Web Locks manager and one
 * backend that rotates refresh tokens like the server's rotation, with one difference: the server
 * answers a grace presentation with a new session of the same family, and this backend answers
 * with the live successor itself.
 *
 * Each `createAuthFetch` or `createAuthClient` a spec builds is one page; the pages share the jar,
 * the lock manager and the backend, and nothing else.
 */

export interface Jar {
  access: 'valid' | 'expired'
  refresh: string
}

/** What the backend counted. */
export interface ServerLog {
  rotations: number
  graces: number
  reuses: number
  /** Refresh requests in flight at once, at their peak. */
  peak: number
  /** Refresh requests received. */
  refreshes: number
}

const ANSWER_DELAY_MS = 5

const later = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })

/**
 * The backend: a live token, a single-use grace pointer for the token it replaced, and a family
 * that is revoked by any other presentation. A refresh request carries the jar's token as it is
 * when the request is sent, and the answer's cookie lands after a delay.
 */
class Backend {
  readonly log: ServerLog = { rotations: 0, graces: 0, reuses: 0, peak: 0, refreshes: 0 }
  private live: string | null
  private readonly grace = new Map<string, string>()
  private counter = 0
  private lose = 0
  private failWith: number | null = null
  private inFlight = 0

  constructor(private readonly jar: Jar) {
    this.live = jar.refresh
  }

  loseNextAnswer(): void {
    this.lose++
  }

  failNextRefreshWith(status: number): void {
    this.failWith = status
  }

  endWindow(): void {
    this.grace.clear()
  }

  private present(sent: string): { status: number; next: string | null } {
    if (this.live !== null && sent === this.live) {
      const next = `rt${++this.counter}`
      this.grace.set(sent, next)
      this.live = next
      this.log.rotations++
      return { status: 200, next }
    }
    const recovered = this.grace.get(sent)
    if (recovered !== undefined && recovered === this.live) {
      this.grace.delete(sent)
      this.log.graces++
      return { status: 200, next: recovered }
    }
    this.live = null
    this.log.reuses++
    return { status: 401, next: null }
  }

  private async refresh(): Promise<Response> {
    this.log.refreshes++
    this.inFlight++
    this.log.peak = Math.max(this.log.peak, this.inFlight)
    try {
      if (this.failWith !== null) {
        const status = this.failWith
        this.failWith = null
        await later(ANSWER_DELAY_MS)
        return new Response('{}', { status })
      }
      const { status, next } = this.present(this.jar.refresh)
      await later(ANSWER_DELAY_MS)
      if (this.lose > 0) {
        this.lose--
        throw new TypeError('Failed to fetch')
      }
      if (status === 200 && next !== null) {
        this.jar.refresh = next
        this.jar.access = 'valid'
      }
      return json(
        status,
        status === 200 ? { ok: true } : { error: { code: 'auth.refresh_token_invalid' } }
      )
    } finally {
      this.inFlight--
    }
  }

  async handle(input: RequestInfo | URL): Promise<Response> {
    const url = String(input)
    if (url.endsWith('/auth/refresh') || url.endsWith('/client-refresh')) return this.refresh()
    if (this.jar.access === 'expired') return json(401, { error: { code: 'auth.token_invalid' } })
    return new Response('{}', { status: 200 })
  }
}

/** The backend over a jar, as the pieces a spec uses. */
export function makeServer(jar: Jar): {
  fetchImpl: (input: RequestInfo | URL) => Promise<Response>
  log: ServerLog
  loseNextAnswer: () => void
  failNextRefreshWith: (status: number) => void
  /** The grace pointers expire: a consumed token is no longer recoverable. */
  endWindow: () => void
} {
  const backend = new Backend(jar)
  return {
    fetchImpl: (input) => backend.handle(input),
    log: backend.log,
    loseNextAnswer: () => backend.loseNextAnswer(),
    failNextRefreshWith: (status) => backend.failNextRefreshWith(status),
    endWindow: () => backend.endWindow()
  }
}

/** A Web Locks manager with the exclusive queue and the abort of a pending request. */
export class FakeLocks {
  /** The name of every request made, in order. */
  readonly requested: string[] = []
  private readonly tails = new Map<string, Promise<void>>()
  /** When set, the next request rejects with it instead of queueing. */
  rejectNextWith: Error | null = null

  request(
    name: string,
    options: { signal: AbortSignal },
    callback: () => Promise<unknown>
  ): Promise<unknown> {
    this.requested.push(name)
    if (this.rejectNextWith !== null) {
      const err = this.rejectNextWith
      this.rejectNextWith = null
      return Promise.reject(err)
    }
    return new Promise((resolve, reject) => {
      let started = false
      let aborted = false
      options.signal.addEventListener('abort', () => {
        if (started) return
        aborted = true
        reject(new DOMException('The request was aborted.', 'AbortError'))
      })
      const tail = this.tails.get(name) ?? Promise.resolve()
      this.tails.set(
        name,
        tail.then(async () => {
          if (aborted) return
          started = true
          try {
            resolve(await callback())
          } catch (err: unknown) {
            reject(err)
          }
        })
      )
    })
  }

  /**
   * Hold a lock the way another tab does, until the returned function releases it.
   *
   * @returns The release.
   */
  hold(name: string): () => void {
    let release = (): void => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    void this.request(name, { signal: new AbortController().signal }, () => held)
    return release
  }
}

/** The part of a lock manager a page install needs: the class below, or any manager with its calls. */
export type PageLocks = Pick<FakeLocks, 'request'> & {
  query?: () => Promise<{ held: Array<{ name: string }> }>
}

/** The globals the page install replaces. */
type PageGlobal = 'document' | 'navigator' | 'location'

/** Each global's descriptor as it was before the install; a map, so no key is a computed access. */
const saved = new Map<PageGlobal, PropertyDescriptor | undefined>()

function define(name: PageGlobal, value: unknown): void {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
}

/**
 * Make this process look like a page: a `document`, a `navigator` with the lock manager given, and
 * a `location`. Pass `undefined` for a browser without the Web Locks API.
 *
 * @returns The lock manager installed, if any.
 */
export function installPage(
  locks: PageLocks | undefined,
  href = 'https://app.test/dash',
  baseURI = href
): void {
  for (const name of ['document', 'navigator', 'location'] as const) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
  }
  define('document', { baseURI })
  define('navigator', locks === undefined ? {} : { locks })
  define('location', { href })
}

/** Put the globals back as `installPage` found them. */
export function uninstallPage(): void {
  for (const name of ['document', 'navigator', 'location'] as const) {
    const before = saved.get(name)
    if (before === undefined) Reflect.deleteProperty(globalThis, name)
    else Object.defineProperty(globalThis, name, before)
  }
}
