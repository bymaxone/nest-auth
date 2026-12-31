/**
 * One refresh at a time per endpoint, across every page of the origin.
 *
 * Client layer: used by the cookie wrapper (`createAuthFetch`) and the cookie client's explicit
 * `refresh()`. Not part of the public API.
 *
 * Why it exists: the refresh cookie is shared by every tab of an origin, and the server accepts
 * ONE presentation of a consumed token inside its grace window. The per-page single flight cannot
 * see another page, so three tabs that renew together send one cookie three times and the third
 * is read as a replay. A Web Lock held across the request serializes them: the browser stores
 * the answer's `Set-Cookie` before `fetch` resolves, so the next page sends the rotated token.
 *
 * The lock exists only in a browsing context. Node 26 has `navigator.locks` too, but there it is
 * process-wide, and an endpoint-keyed lock would queue the refreshes of unrelated users of a
 * server. Where there is no lock, `run` is called directly.
 */

/** The part of `LockManager` this module calls, so it does not depend on the DOM typings. */
interface LockManagerLike {
  request: (
    name: string,
    options: { signal: AbortSignal },
    callback: () => Promise<unknown> | unknown
  ) => Promise<unknown>
  /** Absent in an engine that does not list locks; then no extra presentation is known. */
  query?: () => Promise<{ held?: ReadonlyArray<{ name?: string }> }>
}

/** The held locks of the extra presentations of this endpoint, none when they cannot be listed. */
async function listedHedges(locks: LockManagerLike, name: string): Promise<string[]> {
  try {
    const snapshot = await locks.query?.()
    return (snapshot?.held ?? [])
      .map((lock) => lock.name)
      .filter((n): n is string => typeof n === 'string' && n.startsWith(`${name}:hedge:`))
  } catch {
    return []
  }
}

/**
 * List the extra presentations of the endpoint that are in flight and wait until each has ended.
 *
 * The page script of `serializeTabRefresh` lets one waiting tab present the cookie a second time
 * while it holds only a lock named `<main lock>:hedge:<id>`. A refresh sent now would rotate the
 * token before that presentation arrives, which the server then reads as a replay of a rotated
 * token. Only locks held at the moment of the query are waited on, and a lock is held only while
 * its tab is open: when that tab closes with its request still in transit, the lock is released
 * at once and nothing here can tell. An engine without `query`, a
 * `query` that fails and a request the lock manager refuses all mean no extra presentation is
 * known, so this never rejects.
 */
async function awaitExtraPresentations(
  locks: LockManagerLike,
  name: string,
  signal: AbortSignal
): Promise<void> {
  const held = await listedHedges(locks, name)
  await Promise.allSettled(
    held.map(async (hedge) => locks.request(hedge, { signal }, () => undefined))
  )
}

/**
 * The lock manager of this page, `undefined` outside a browsing context or without the API. An
 * object without `request` is returned as it is: the call then throws before any grant, and the
 * refresh runs unlocked like any other refused request.
 */
function lockManager(): LockManagerLike | undefined {
  if (typeof document === 'undefined') return undefined
  return (globalThis.navigator as { locks?: LockManagerLike } | undefined)?.locks
}

/**
 * The name of the lock for a refresh endpoint.
 *
 * The endpoint is resolved the way `fetch` resolves it: against the base URL of the document in a
 * page (a `<base href>` moves it away from the page location), against the location elsewhere.
 * The fragment is dropped, since it is never sent. The query stays, because it can select the
 * route (`/rpc?op=refresh`), so the lock and the route match use one key.
 *
 * @param endpoint - The refresh URL as it is sent: absolute, or relative to the page.
 * @returns The lock name, or `undefined` when the endpoint cannot be resolved to a URL.
 */
export function refreshLockName(endpoint: string): string | undefined {
  try {
    const base = (globalThis.document as { baseURI?: string } | undefined)?.baseURI
    const url = new URL(endpoint, base ?? globalThis.location?.href)
    return `@bymax-one/nest-auth:refresh:${url.origin}${url.pathname}${url.search}`
  } catch {
    return undefined
  }
}

/**
 * Run a refresh while holding the lock of its endpoint, after the extra presentations of the page
 * script that its tabs hold a lock for. An extra presentation whose tab closed with its request in
 * transit holds none, so the refresh can still rotate the token before that request arrives.
 *
 * @param endpoint - The refresh URL, which names the lock.
 * @param waitMs - How long to wait for the lock and for the extra presentations of the page script
 *   that are in flight when it is granted, listing them included, `0` to wait without a bound
 *   (a listing that never settles then waits too). The refresh itself keeps
 *   its own timeout, which starts once it is sent.
 * @param run - The refresh. Called directly when there is no lock to take, or when taking it fails
 *   for a reason other than the wait running out.
 * @param onExpired - What the call answers when the wait runs out before the refresh may be sent. It
 *   may throw. The refresh is not sent in that case: an unlocked one is the race this prevents.
 * @returns What `run` or `onExpired` produced. A rejection of `run` is passed on unchanged.
 */
export async function underRefreshLock<T>(
  endpoint: string,
  waitMs: number,
  run: () => Promise<T>,
  onExpired: () => T
): Promise<T> {
  const locks = lockManager()
  if (locks === undefined) return run()
  const name = refreshLockName(endpoint)
  if (name === undefined) return run()

  const controller = new AbortController()
  const timer = waitMs > 0 ? setTimeout(() => controller.abort(), waitMs) : undefined
  // Created before the request, so an abort between the grant and the callback is not missed.
  const aborted = new Promise<void>((resolve) =>
    controller.signal.addEventListener('abort', () => resolve(), { once: true })
  )
  let granted = false
  try {
    return (await locks.request(name, { signal: controller.signal }, async () => {
      await Promise.race([awaitExtraPresentations(locks, name, controller.signal), aborted])
      // The bound ran out while the extra presentations were listed or waited on: nothing is sent.
      if (controller.signal.aborted) throw new DOMException('The wait ran out.', 'AbortError')
      granted = true
      clearTimeout(timer)
      return run()
    })) as T
  } catch (err: unknown) {
    // Once the lock was granted, a rejection is the refresh's own.
    if (granted) throw err
    // Not granted: either our own timer gave up waiting, or the lock manager refused the request.
    return controller.signal.aborted ? onExpired() : run()
  } finally {
    clearTimeout(timer)
  }
}
