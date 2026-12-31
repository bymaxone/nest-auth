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
    callback: () => Promise<unknown>
  ) => Promise<unknown>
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
 * Run a refresh while holding the lock of its endpoint.
 *
 * @param endpoint - The refresh URL, which names the lock.
 * @param waitMs - How long to wait for the lock, `0` to wait without a bound. The refresh itself
 *   keeps its own timeout, which starts once the lock is held.
 * @param run - The refresh. Called directly when there is no lock to take, or when taking it fails
 *   for a reason other than the wait running out.
 * @param onExpired - What the call answers when the wait runs out before the lock is granted. It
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
  let granted = false
  try {
    return (await locks.request(name, { signal: controller.signal }, () => {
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
