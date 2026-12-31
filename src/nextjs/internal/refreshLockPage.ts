/**
 * The page and the script that let a browser navigation take part in the refresh lock.
 *
 * @layer nextjs-internal
 *
 * A tab restored by the browser is redirected by the proxy to the silent-refresh route with no
 * page script running, so nothing orders it against the other restored tabs: they present one
 * refresh cookie together, and the server reads every presentation after the first two (the
 * rotation and one inside its grace window) as a replay. This module answers such a
 * navigation with a small page instead. Its script takes the same Web Lock the client uses
 * (`@bymax-one/nest-auth:refresh:<origin><path><query>` of the client refresh endpoint), refreshes
 * through that endpoint while holding it, and only then navigates on, so the next restored tab
 * sends the rotated cookie.
 *
 * The script is a static external file, served by the silent-refresh route itself. An inline
 * script would be blocked by any host policy that restricts `script-src` to `'self'`, and a nonce
 * or hash stacked on that policy is blocked as well. Everything that varies per request travels in
 * `data-*` attributes of the script element, HTML-escaped, and the script validates each of them
 * again before using it.
 */

import { NextResponse } from 'next/server.js'
import type { NextRequest } from 'next/server.js'

import { AUTH_PROXY_ROUTES } from '@bymax-one/nest-auth/shared'

import { isSafeSameOriginPath } from '../helpers/routeHandlerUtils'

/** Query parameter that selects the static script instead of a refresh. */
export const LOCK_SCRIPT_PARAM = 'script'

/** Value of {@link LOCK_SCRIPT_PARAM} that selects the script. */
export const LOCK_SCRIPT_VALUE = 'refresh-lock'

/** Query parameter that asks for the plain redirect handler, with no page and no script. */
export const PLAIN_PARAM = 'plain'

/**
 * How long a tab that has left for the plain route keeps the lock when its document is never
 * replaced (a destination that answers `204`, for example). The browser releases the lock sooner,
 * when the document unloads.
 */
export const HOLD_MAX_MS = 60000

/**
 * When the page leaves for the plain route on its own. It applies only when the script does not
 * run (blocked, or failed to load): a script that runs cancels the deadline first thing, with
 * `window.stop()`. The cost is a blank page of this length when the script cannot run.
 */
export const PAGE_DEADLINE_SECONDS = 60

/** The title of the page, set again by the script after `document.open()` erases it. */
export const PAGE_TITLE = 'Restoring your session'

/**
 * Prefix of the key under which a tab records its last successful refresh as `<id> <time>`: the id
 * of the attempt that succeeded and the time. The lock name is appended, so two refresh endpoints
 * on one origin keep separate records. A bare time, as an earlier script wrote it, reads as id ''.
 */
const STORAGE_KEY_PREFIX = '@bymax-one/nest-auth:refreshed:'

/**
 * Prefix of the key under which the tab that holds the lock records `<id> <time>` when it starts
 * to present the cookie, and of the key that names the attempt whose single extra presentation
 * (the hedge) has been spent. The lock name is appended, as for {@link STORAGE_KEY_PREFIX}.
 */
const STARTED_KEY_PREFIX = '@bymax-one/nest-auth:started:'
const HEDGED_KEY_PREFIX = '@bymax-one/nest-auth:hedged:'

/**
 * How often a waiting tab reads the records of the other tabs again. A tab learns of an attempt
 * only by this timed read; a `storage` event is the fast path for a success, which leaves the tab
 * at once instead of within this long.
 */
export const RECHECK_MS = 1000

/** Largest value the server accepts for `jwt.refreshGraceWindowSeconds`. */
export const GRACE_MAX_SECONDS = 300

/**
 * The script. Plain ES2015 with no module syntax, no reference to anything outside it, and no
 * template placeholders: it must run unchanged after the package is minified.
 *
 * The script cancels the page's pending refresh deadline with `window.stop()` followed by
 * `document.open()` and `document.close()`, synchronously and before anything else: a call from the
 * lock callback or a load listener would abort the refresh request in flight. Neither call cancels
 * the deadline in every engine alone. Measured on a page with this markup, `stop()` cancels it in
 * Chromium 148 and Firefox 150.0.2 but not in WebKit 26.4 (Playwright build), and `open()` cancels
 * it in Firefox and WebKit but not in Chromium. The script reads `document.currentScript` and
 * `document.baseURI` first, because `open()` resets the document, and sets the title again after
 * it, because `open()` erases it.
 *
 * The script then waits for the lock without a bound. The refresh request is never aborted: an
 * abort cannot undo a rotation the server is completing, and a second presentation of the same
 * cookie after the grace window is itself a replay. The holder records its attempt (an id and a
 * start time) before it sends. While that attempt is undecided, one waiting tab takes a lock named
 * after the attempt's id and presents the cookie once more, from a third of the grace window (1.5 s
 * at least, 10 s at most) after the start until the later of the window minus 2 s and two thirds of
 * the window; a tab that arrives later inside that span presents at once, and the span is checked
 * again once the lock is granted. A waiting tab reads the holder's record, and the record of a
 * success, again every {@link RECHECK_MS} (sooner when the extra presentation is due), and a
 * `storage` event for the success record reads them at once, so a tab that receives no event still
 * presents on time and leaves within that long of a success. A success leaves every tab that has no
 * request of its own in flight; the in flight rule below makes the exception. A refusal leaves
 * nobody presenting for that attempt. No page presents while that request is in flight: a tab
 * granted the main lock, and a tab sent to the plain route, first wait on the lock of the last
 * recorded attempt. A grace window below 3 s, which makes the latest moment
 * fall before the earliest, and a page without `localStorage` get no extra presentation. A refresh
 * that is refused or fails (a network error, or a redirect, which the `redirect` option turns into
 * a failure) marks the attempt as spent, waits for any extra presentation of it to end, removes the
 * attempt's record and then either leaves for the destination, when that presentation succeeded, or
 * sends the tab to the plain route. It keeps the lock until the document unloads, or for {@link
 * HOLD_MAX_MS} when it does not, so the next tab does not present a cookie that this request was
 * still deciding about.
 *
 * The fragment of the page's URL is carried to the destination, as a redirect would have done,
 * whenever the script runs; the deadline and `<noscript>` routes lose it.
 *
 * Skip rule: under the lock, a tab skips its own refresh only when another tab stored a success
 * time later than this script's own start and not later than now. A time recorded before the script
 * started never qualifies, and a page that comes back from the proxy has a later start, so it
 * always refreshes. A success recorded after the script started, followed by a logout in another
 * tab, can still cause a skip; the destination then answers for the missing session as usual.
 *
 * In flight rule: a tab whose own presentation is in flight leaves only on a success of that
 * presentation. The holder leaves on a record that carries its own attempt's id (its own answer, or
 * the extra presentation of that attempt, which writes the id of the attempt it belongs to); the
 * success of an earlier holder, however late it becomes visible, does not count. A tab making the
 * extra presentation leaves on nothing but its own answer: a success then writes the record, a
 * refusal or failure reads the records again. A tab that has left never starts a presentation.
 *
 * A script request that connects and never answers keeps the browser's load event from firing,
 * and the page's refresh deadline does not run before it does; `async` does not change that
 * (measured in Chrome 158). A script that is blocked or fails fast does not have that effect.
 */
export const LOCK_SCRIPT = `(function () {
  var el = document.currentScript;
  var base = document.baseURI;
  window.stop();
  document.open();
  document.close();
  document.title = ${JSON.stringify(PAGE_TITLE)};
  var startedAt = Date.now();
  var dest = el && el.getAttribute('data-destination');
  var endpoint = el && el.getAttribute('data-endpoint');
  var grace = Number(el && el.getAttribute('data-grace'));
  var holdMs = ${HOLD_MAX_MS};
  var left = false;
  var holding = false;
  var sent = '';
  var hedging = false;
  var hedged;
  var timer = 0;
  function noop() {}
  function sameOriginPath(p) {
    if (typeof p !== 'string' || p.charAt(0) !== '/' || p.charAt(1) === '/') return false;
    if (/[\\u0000-\\u001f\\u007f\\\\]/.test(p)) return false;
    try { return new URL(p, location.origin).origin === location.origin; } catch (e) { return false; }
  }
  function go(url) {
    if (left) return;
    left = true;
    clearTimeout(timer);
    location.replace(url);
  }
  function plain() {
    go(location.pathname + '?${PLAIN_PARAM}=1&redirect=' + encodeURIComponent(sameOriginPath(dest) ? dest : '/') + location.hash);
  }
  function done() {
    go(dest + (dest.indexOf('#') < 0 ? location.hash : ''));
  }
  function stay() {
    plain();
    return new Promise(function (release) { setTimeout(release, holdMs); });
  }
  if (!sameOriginPath(dest) || !sameOriginPath(endpoint) || !navigator.locks) return plain();
  var name = '@bymax-one/nest-auth:refresh:' + (function () {
    var u = new URL(endpoint, base);
    return u.origin + u.pathname + u.search;
  })();
  var tail = name.slice(name.indexOf(':refresh:') + 9);
  var key = ${JSON.stringify(STORAGE_KEY_PREFIX)} + tail;
  var startKey = ${JSON.stringify(STARTED_KEY_PREFIX)} + tail;
  var hedgedKey = ${JSON.stringify(HEDGED_KEY_PREFIX)} + tail;
  var first = Math.max(1.5, Math.min(10, grace / 3)) * 1000;
  var last = Math.max(grace - 2, grace * 2 / 3) * 1000;
  function read(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function write(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function success() {
    var p = (read(key) || '').split(' ');
    var t = Number(p[p.length - 1]);
    return t ? { id: p.length > 1 ? p[0] : '', t: t } : null;
  }
  function succeeded() {
    var r = success();
    if (!r || !(r.t > startedAt && r.t <= Date.now())) return false;
    return !hedging && (!sent || r.id === sent);
  }
  function started() {
    var p = (read(startKey) || '').split(' ');
    var t = Number(p[1]);
    return p[0] ? { id: p[0], t: t } : null;
  }
  function retire() {
    try { localStorage.removeItem(startKey); } catch (e) {}
  }
  function present() {
    return fetch(endpoint, {
      method: 'POST',
      credentials: 'same-origin',
      redirect: 'error',
      headers: { accept: 'application/json' }
    });
  }
  function succeed(id) {
    write(key, id + ' ' + Date.now());
    done();
  }
  function barrier(id) {
    return id ? navigator.locks.request(name + ':hedge:' + id, noop).then(noop, noop) : Promise.resolve();
  }
  function hedge(r) {
    navigator.locks.request(name + ':hedge:' + r.id, { ifAvailable: true }, function (lock) {
      var cur = started() || {};
      if (!lock || left || holding || cur.id !== r.id || read(hedgedKey) === r.id) return;
      if (!(Date.now() - cur.t <= last) || !write(hedgedKey, r.id)) return;
      hedging = true;
      hedged = present().then(function (res) {
        hedging = false;
        if (res.ok) succeed(r.id); else tick();
      }, function () {
        hedging = false;
        tick();
      });
      return hedged;
    }).catch(noop);
  }
  function tick() {
    clearTimeout(timer);
    if (left) return;
    if (succeeded()) return done();
    var wait = ${RECHECK_MS};
    var r = started();
    var age = r ? Date.now() - r.t : NaN;
    if (!holding && age >= first) hedge(r);
    else if (age < first) wait = Math.min(wait, first - age);
    timer = setTimeout(tick, wait);
  }
  function fail(id) {
    sent = '';
    write(hedgedKey, id);
    return barrier(id).then(function () {
      retire();
      return succeeded() ? done() : stay();
    });
  }
  function attempt() {
    if (left) return;
    if (succeeded()) return done();
    var id = Math.random().toString(36).slice(2);
    write(startKey, id + ' ' + Date.now());
    sent = id;
    return present().then(function (res) {
      if (!res.ok) return fail(id);
      retire();
      return succeed(id);
    }, function () { return fail(id); });
  }
  navigator.locks.request(name, function () {
    holding = true;
    var prior = started();
    return barrier(prior && prior.id).then(function () { return hedged; }).then(attempt);
  }).catch(plain);
  addEventListener('storage', function (e) {
    if (e.key === key) tick();
  });
  tick();
})();
`

/** Escapes a value for use inside a double-quoted HTML attribute. */
function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

/**
 * Whether the request is a top-level document navigation. Anything else, and a request that does
 * not say, keeps the plain redirect.
 *
 * @param headers - The request headers.
 */
export function isDocumentNavigation(headers: { get(name: string): string | null }): boolean {
  return (
    headers.get('sec-fetch-dest') === 'document' && headers.get('sec-fetch-mode') === 'navigate'
  )
}

/** What {@link buildRefreshLockPage} needs from the handler. */
export interface RefreshLockPageInput {
  /** The destination, already reduced to a same-origin path by `resolveSafeDestination`. */
  readonly destination: string
  /** The client refresh endpoint, the one whose lock the client takes. */
  readonly endpoint: string
  /** The URL of the script, relative to the route that serves it. */
  readonly scriptUrl: string
  /** The server's `jwt.refreshGraceWindowSeconds`, which the script reads as `data-grace`. */
  readonly graceWindowSeconds: number
}

/**
 * Builds the page that takes the lock. Every value reaches the markup escaped, and the plain
 * route is the target of the `<noscript>` and the deadline both, so a browser that never runs the
 * script still reaches the plain redirect.
 *
 * @param input - The validated destination, the endpoint and the script URL.
 * @returns The HTML document.
 */
export function buildRefreshLockPage(input: RefreshLockPageInput): string {
  const plain = escapeAttribute(
    `?${PLAIN_PARAM}=1&redirect=${encodeURIComponent(input.destination)}`
  )
  return (
    `<!doctype html><html><head><meta charset="utf-8"><title>${PAGE_TITLE}</title>` +
    `<noscript><meta http-equiv="refresh" content="0;url=${plain}"></noscript>` +
    `<meta http-equiv="refresh" content="${PAGE_DEADLINE_SECONDS};url=${plain}">` +
    '</head><body>' +
    `<script async src="${escapeAttribute(input.scriptUrl)}" data-destination="${escapeAttribute(input.destination)}" ` +
    `data-endpoint="${escapeAttribute(input.endpoint)}" data-grace="${input.graceWindowSeconds}"></script>` +
    '</body></html>'
  )
}

/** What the handler asks of the locked page. */
export interface LockedPage {
  /**
   * The response for this request when the page or the script applies, otherwise `undefined` and
   * the handler goes on with the plain redirect.
   */
  respond(request: NextRequest, destination: string): NextResponse | undefined
}

const SCRIPT_HEADERS = {
  'content-type': 'text/javascript; charset=utf-8',
  'cache-control': 'no-cache',
  'x-content-type-options': 'nosniff'
} as const

const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store, no-cache',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer'
} as const

/**
 * Builds the locked-page responder for one handler, or nothing when the option is off.
 *
 * @param clientRefreshPath - The client refresh route; defaults to the package's own.
 * @param option - The `serializeTabRefresh` option: absent or falsy keeps the plain redirect.
 * @throws {Error} When the path is not a same-origin pathname, or the window is not an integer from 0 to 300.
 */
export function makeLockedPage(
  clientRefreshPath: string | undefined,
  option: { readonly graceWindowSeconds: number } | undefined
): LockedPage | undefined {
  if (!option) return undefined
  const graceWindowSeconds: unknown = option.graceWindowSeconds
  if (
    typeof graceWindowSeconds !== 'number' ||
    !Number.isInteger(graceWindowSeconds) ||
    graceWindowSeconds < 0 ||
    graceWindowSeconds > GRACE_MAX_SECONDS
  ) {
    throw new Error(
      `createSilentRefreshHandler: serializeTabRefresh.graceWindowSeconds must be an integer between 0 and ${GRACE_MAX_SECONDS} (the server's jwt.refreshGraceWindowSeconds), got ${String(graceWindowSeconds)}.`
    )
  }
  const endpoint = clientRefreshPath ?? AUTH_PROXY_ROUTES.clientRefresh
  if (!isSafeSameOriginPath(endpoint)) {
    throw new Error(
      `createSilentRefreshHandler: clientRefreshPath "${endpoint}" must be a same-origin pathname starting with "/" (not "//") and must not contain CR/LF/NUL/backslash characters.`
    )
  }
  const scriptUrl = `?${LOCK_SCRIPT_PARAM}=${LOCK_SCRIPT_VALUE}`
  return {
    respond(request: NextRequest, destination: string): NextResponse | undefined {
      const params = request.nextUrl.searchParams
      if (params.get(LOCK_SCRIPT_PARAM) === LOCK_SCRIPT_VALUE) {
        return new NextResponse(LOCK_SCRIPT, { status: 200, headers: SCRIPT_HEADERS })
      }
      if (params.get(PLAIN_PARAM) !== null || !isDocumentNavigation(request.headers))
        return undefined
      const body = buildRefreshLockPage({ destination, endpoint, scriptUrl, graceWindowSeconds })
      return new NextResponse(body, { status: 200, headers: PAGE_HEADERS })
    }
  }
}
