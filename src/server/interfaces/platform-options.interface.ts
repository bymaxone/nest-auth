/**
 * @fileoverview The `platform` option group of `BymaxAuthModuleOptions`.
 *
 * Declared apart so the main options interface stays within its length limit; the module's
 * options type extends it, so the group is read as `options.platform`.
 *
 * @layer Interfaces
 */

/** The platform plane's options, mixed into `BymaxAuthModuleOptions`. */
export interface PlatformOptionGroup {
  /**
   * Platform administration module configuration.
   * When enabled, registers platform admin endpoints and guards.
   */
  platform?: {
    /**
     * Enables platform admin login, guards, and controllers.
     * Requires `roles.platformHierarchy` to be defined.
     * Default: `false`
     */
    enabled?: boolean

    /**
     * How the platform administrator's credentials travel. Independent of the dashboard's
     * `tokenDelivery`: the two planes are configured separately and share no cookie.
     *
     * - `'bearer'` — the tokens are in the response body and the access token comes back in the
     *   `Authorization` header. This is the default; the platform routes answer with those
     *   tokens and need no origin check.
     * - `'cookie'` — the tokens travel in HttpOnly cookies only. The body carries the admin and no
     *   token, the `Authorization` header and a body refresh token are ignored, and the platform
     *   routes become fail-closed against cross-site requests: they refuse any state-changing
     *   request that is not same-origin or from an origin listed in `platform.trustedOrigins`.
     *   Requires `platform.trustedOrigins` to be non-empty and `cookie-parser` to be mounted.
     *
     * Setting it requires `platform.enabled: true`.
     * Default: `'bearer'`
     */
    tokenDelivery?: 'bearer' | 'cookie'

    /**
     * Whether a platform administrator must have a second factor.
     *
     * - `'optional'` — an administrator may sign in without MFA. One who has enrolled is still
     *   held to it on every request. This is the default.
     * - `'required'` — an administrator who has not enrolled can sign in and reach only the routes
     *   that enrol (`GET me`, `POST mfa/setup`, `POST mfa/verify-enable`); every other platform
     *   route answers `403 auth.mfa_enrollment_required`, and `POST mfa/disable` answers
     *   `403 auth.forbidden`. Requires `platform.enabled: true` and the `mfa` group.
     *
     * Default: `'optional'`
     */
    mfa?: 'optional' | 'required'

    /**
     * Whether every platform request re-reads the administrator's status and refuses one whose
     * account is blocked, suspended or gone. The read is never cached. Set `false` only when the
     * host ends a blocked administrator's session by another means.
     * Default: `true`
     */
    checkStatus?: boolean

    /**
     * The origins allowed to make a state-changing request to a platform route in cookie mode,
     * each a full origin (`'https://admin.example.com'`) compared verbatim with the request's
     * `Origin` header, or with the origin of its `Referer` when there is no `Origin`. No wildcards.
     *
     * Required and non-empty when `tokenDelivery` is `'cookie'`: the module never learns its own
     * origin, so a request that is not marked same-origin by the browser (`Sec-Fetch-Site`) is
     * accepted only when its origin is named here, and one the browser marks cross-site never is.
     * Unused in bearer mode.
     * Default: `[]`
     */
    trustedOrigins?: string[]

    /**
     * Names and paths of the platform cookies. Used only when `tokenDelivery` is `'cookie'`. Every
     * cookie is HttpOnly, `SameSite=Strict` and host-only (no `Domain`), `Secure` follows
     * `secureCookies`.
     */
    cookies?: {
      /**
       * Name of the access-token cookie. Must differ from every other cookie this module sets.
       * Default: `'platform_access_token'`, or `'__Host-platform_access_token'` when
       * `secureCookies` is on and `accessCookiePath` is `'/'`.
       */
      accessTokenName?: string

      /**
       * Name of the refresh-token cookie. Must differ from every other cookie this module sets.
       * Default: `'platform_refresh_token'`
       */
      refreshTokenName?: string

      /**
       * Path of the access-token cookie; it must cover every platform route.
       * Default: `'/'`
       */
      accessCookiePath?: string

      /**
       * Path of the refresh-token cookie; it must cover `platform/refresh` and `platform/logout`
       * under the route prefix. Under a Nest global prefix or a version segment, which the module
       * cannot see, write the whole path (`'/api/auth/platform'`): the default is written for none.
       * Default: `'/<routePrefix>/platform'`
       */
      refreshCookiePath?: string

      /**
       * Path of the MFA temp-token cookie; it must cover `platform/mfa/challenge`. Under a Nest global
       * prefix or a version segment write the whole path (`'/api/auth/platform/mfa'`).
       * Default: `'/<routePrefix>/platform/mfa'`
       */
      mfaTempCookiePath?: string
    }
  }
}
