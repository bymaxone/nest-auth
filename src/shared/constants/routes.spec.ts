import {
  AUTH_PLATFORM_MFA_ROUTES,
  AUTH_PLATFORM_ROUTES,
  AUTH_PROXY_ROUTES,
  AUTH_REFRESH_SKIP_PATH_SUFFIXES,
  buildAuthRefreshSkipSuffixes
} from './routes'
import { expectLinearScaling } from '../__tests__/_scaling'

/**
 * Coverage suite for {@link buildAuthRefreshSkipSuffixes}.
 *
 * The factory composes the pathname-suffix list that `createAuthFetch`
 * consults before attempting a transparent refresh. A regression in
 * either the prefix-normalization branch or the empty-prefix branch
 * would silently break 401 handling on non-default deployments, so
 * both branches are exercised explicitly here.
 */
describe('buildAuthRefreshSkipSuffixes', () => {
  // Default call (no argument) must match the backwards-compat
  // constant exported for the canonical `'auth'` prefix, guaranteeing
  // that existing consumers who imported `AUTH_REFRESH_SKIP_PATH_SUFFIXES`
  // before the factory existed keep receiving the same values.
  it('returns the default-prefix suffixes identical to AUTH_REFRESH_SKIP_PATH_SUFFIXES', () => {
    expect(buildAuthRefreshSkipSuffixes()).toEqual(AUTH_REFRESH_SKIP_PATH_SUFFIXES)
  })

  // Non-default NestJS prefixes are the whole reason the factory
  // exists — a `routePrefix: 'authentication'` deployment must
  // receive suffixes like `/authentication/login` instead of
  // `/auth/login`, or 401s will spuriously trigger refreshes.
  it('composes suffixes using the supplied routePrefix', () => {
    const suffixes = buildAuthRefreshSkipSuffixes('authentication')

    expect(suffixes).toContain('/authentication/login')
    expect(suffixes).toContain('/authentication/platform/refresh')
    expect(suffixes).not.toContain('/auth/login')
  })

  // Layered deployments mount the auth module under a prefix like
  // `'api/v1/auth'`. Leading/trailing slashes are normalized so
  // consumers can pass either `'api/v1/auth'`, `'/api/v1/auth'`, or
  // `'/api/v1/auth/'` and receive the same suffix list.
  it('normalizes leading and trailing slashes in the prefix', () => {
    const bare = buildAuthRefreshSkipSuffixes('api/v1/auth')
    const leading = buildAuthRefreshSkipSuffixes('/api/v1/auth')
    const both = buildAuthRefreshSkipSuffixes('/api/v1/auth/')

    expect(bare).toEqual(leading)
    expect(bare).toEqual(both)
    expect(bare).toContain('/api/v1/auth/login')
  })

  // The empty-prefix branch is reachable when a consumer mounts auth
  // at the root (`routePrefix: ''` or `'/'`). Every controller path
  // must then appear at the root (`/login`, `/refresh`, …) — without
  // this branch, the normalized-prefix concatenation would emit a
  // leading `//` that would never match real URLs.
  it('emits root-relative suffixes when the prefix is empty', () => {
    const emptyString = buildAuthRefreshSkipSuffixes('')
    const slash = buildAuthRefreshSkipSuffixes('/')
    const slashes = buildAuthRefreshSkipSuffixes('///')

    for (const suffixes of [emptyString, slash, slashes]) {
      expect(suffixes).toContain('/login')
      expect(suffixes).toContain('/refresh')
      expect(suffixes).toContain('/platform/login')
      // Proxy endpoints are never prefixed — they must remain
      // exactly as declared regardless of the server routePrefix.
      expect(suffixes).toContain(AUTH_PROXY_ROUTES.clientRefresh)
      expect(suffixes).toContain(AUTH_PROXY_ROUTES.silentRefresh)
      // No suffix must ever start with a double-slash — that would
      // indicate a normalization bug that leaves the list unmatched.
      for (const s of suffixes) {
        expect(s.startsWith('//')).toBe(false)
      }
    }
  })

  // Strips MULTIPLE leading and trailing slashes — not just one. A prefix
  // like `'//auth//'` must collapse to `'auth'` (suffix `/auth/login`). If the
  // normalization regex only removed a single leading or trailing slash, a
  // residual slash would leak into the prefix and emit `//auth/login` or
  // `/auth//login`, neither of which matches a real URL. Edge-case: doubled slashes.
  it('strips multiple leading and trailing slashes (//auth// → auth)', () => {
    const doubled = buildAuthRefreshSkipSuffixes('//auth//')

    expect(doubled).toContain('/auth/login')
    expect(doubled).toContain('/auth/platform/refresh')
    expect(doubled).toEqual(buildAuthRefreshSkipSuffixes('auth'))
    for (const s of doubled) {
      expect(s.includes('//auth')).toBe(false)
      expect(s.includes('auth//')).toBe(false)
    }
  })

  // Proxy endpoints are never prefixed by the NestJS `routePrefix` —
  // they are browser-facing Next.js routes. Assert the suffix list
  // always carries the exact proxy paths regardless of the prefix.
  it('always includes the unprefixed proxy refresh endpoints', () => {
    const custom = buildAuthRefreshSkipSuffixes('mycompany/auth')

    expect(custom).toContain(AUTH_PROXY_ROUTES.clientRefresh)
    expect(custom).toContain(AUTH_PROXY_ROUTES.silentRefresh)
  })

  // The prefix used to be trimmed with `replace(/^\/+|\/+$/g, '')`, which is quadratic on a
  // run of slashes: the `$`-anchored alternative backtracks over every prefix of the run. The
  // input is deployment configuration rather than anything a caller sends, so it was never
  // reachable in practice — but the replacement has to trim exactly the same thing, and a long
  // run has to stay fast enough that the quadratic form could not pass this unnoticed.
  it('trims runs of slashes linearly and to the same result', async () => {
    expect(buildAuthRefreshSkipSuffixes('///authentication///')).toEqual(
      buildAuthRefreshSkipSuffixes('authentication')
    )
    expect(buildAuthRefreshSkipSuffixes('/'.repeat(50_000))).toEqual(
      buildAuthRefreshSkipSuffixes('')
    )

    // A run of slashes alone, and one with a character after it, which is the shape that makes a
    // `$`-anchored pattern backtrack over every prefix of the run.
    await expectLinearScaling(
      (size) => {
        buildAuthRefreshSkipSuffixes('/'.repeat(size))
        buildAuthRefreshSkipSuffixes(`a${'/'.repeat(size)}b`)
      },
      5_000,
      100_000
    )
  })
})

/** Every controller path a refresh can never help, in declaration order, as a client sees it. */
const SKIP_CONTROLLER_PATHS = [
  'register',
  'login',
  'refresh',
  'logout',
  'verify-email',
  'resend-verification',
  'password/forgot-password',
  'password/reset-password',
  'password/verify-otp',
  'password/resend-otp',
  'mfa/challenge',
  'invitations/accept',
  'email/change/confirm',
  'platform/login',
  'platform/refresh',
  'platform/logout',
  'platform/me',
  'platform/sessions',
  'platform/ws-ticket',
  'platform/mfa/challenge',
  'platform/mfa/setup',
  'platform/mfa/verify-enable',
  'platform/mfa/disable',
  'platform/mfa/recovery-codes'
]

describe('the refresh skip list', () => {
  // A path missing from the list launches a refresh that cannot help; an extra one stops a
  // refresh that could. Either changes 401 handling for every consumer on the default prefix,
  // so the whole list is pinned and a change to it shows up as a reviewed diff.
  it('holds exactly the reviewed paths, then the two proxy entry points', () => {
    expect(buildAuthRefreshSkipSuffixes('auth')).toStrictEqual([
      ...SKIP_CONTROLLER_PATHS.map((path) => `/auth/${path}`),
      '/api/auth/client-refresh',
      '/api/auth/silent-refresh'
    ])
  })
})

describe('the refresh skip list and the platform route tables', () => {
  // The list claims to hold the platform surface, ALL of it, and says why: a tenant token must
  // never go to a platform route, and a dashboard refresh cannot repair a platform credential. A
  // route added to a platform table and forgotten here made a tenant wrapper send its token to it
  // and refresh on its 401. So the tables themselves are the source: every value of both is a
  // suffix, under the default prefix and under a custom one.
  const PLATFORM_ROUTES: readonly string[] = [
    ...Object.values(AUTH_PLATFORM_ROUTES),
    ...Object.values(AUTH_PLATFORM_MFA_ROUTES)
  ]

  it.each([['auth'], ['api/v1/auth'], ['/custom/'], ['']])(
    'holds every platform route as a suffix under the prefix %p',
    (prefix) => {
      // Arrange
      const normalized = prefix.replace(/^\/+|\/+$/g, '')
      const base = normalized.length > 0 ? `/${normalized}` : ''

      // Act
      const suffixes = buildAuthRefreshSkipSuffixes(prefix)

      // Assert
      expect(PLATFORM_ROUTES.filter((route) => !suffixes.includes(`${base}/${route}`))).toEqual([])
    }
  )
})
