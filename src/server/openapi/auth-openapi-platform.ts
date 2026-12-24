/**
 * @fileoverview The platform plane's part of the OpenAPI fragment.
 *
 * Apart from the main builder so that file stays within its length limit. The platform plane
 * follows `platform.tokenDelivery`, never the dashboard's `tokenDelivery`.
 *
 * @layer OpenAPI
 */

import type { ResolvedOptions } from '../config/resolved-options'

type FragmentObject = Readonly<Record<string, unknown>>

/** The three security scheme names of the platform plane. */
export const PLATFORM_SECURITY_SCHEMES = {
  platformBearer: 'bymaxPlatformAccessBearer',
  platformAccessCookie: 'bymaxPlatformAccessCookie',
  platformRefreshCookie: 'bymaxPlatformRefreshCookie'
} as const

/** The refresh body of the platform plane in bearer delivery: required, and the only place the token is read. */
const PLATFORM_REFRESH_BODY: FragmentObject = {
  required: true,
  content: {
    'application/json': {
      schema: {
        type: 'object',
        required: ['refreshToken'],
        properties: {
          refreshToken: {
            type: 'string',
            minLength: 1,
            maxLength: 2048,
            description: 'The platform refresh token.'
          }
        }
      }
    }
  }
}

/**
 * The platform plane's delivery, tolerating options built without the platform group.
 *
 * @param options - The options this deployment resolved.
 * @returns `'cookie'` only when the platform group says so; `'bearer'` otherwise.
 */
export function platformDelivery(options: ResolvedOptions): 'bearer' | 'cookie' {
  const platform: ResolvedOptions['platform'] | undefined = options.platform
  return platform?.tokenDelivery ?? 'bearer'
}

/**
 * Describes the three credentials of the platform plane, in bearer or in cookie delivery.
 *
 * @param credential - `platform`, `platformLogout` or `platformRefresh`.
 * @param platformCookie - Whether `platform.tokenDelivery` is `'cookie'`.
 * @returns The operation's `security` and, in bearer delivery, its request body.
 */
export function describePlatform(
  credential: 'platform' | 'platformLogout' | 'platformRefresh',
  platformCookie: boolean
): FragmentObject {
  switch (credential) {
    case 'platform':
      return platformCookie
        ? { security: [{ [PLATFORM_SECURITY_SCHEMES.platformAccessCookie]: [] }] }
        : { security: [{ [PLATFORM_SECURITY_SCHEMES.platformBearer]: [] }] }
    case 'platformLogout':
      // Cookie delivery: the refresh cookie alone ends the session, so the access cookie is an
      // optional extra and the request carries no body.
      if (platformCookie) {
        return {
          security: [
            {
              [PLATFORM_SECURITY_SCHEMES.platformAccessCookie]: [],
              [PLATFORM_SECURITY_SCHEMES.platformRefreshCookie]: []
            },
            { [PLATFORM_SECURITY_SCHEMES.platformRefreshCookie]: [] },
            {}
          ]
        }
      }
      // `@Public()`, deliberately: an operator whose access token expired must still be able to
      // end the session, so the refresh token alone is enough. Both are read and NEITHER is
      // required — the empty alternative beside the bearer scheme is what lets a generated
      // client model the refresh-only logout the server supports.
      return {
        security: [{ [PLATFORM_SECURITY_SCHEMES.platformBearer]: [] }, {}],
        requestBody: { ...PLATFORM_REFRESH_BODY, required: false }
      }
    case 'platformRefresh':
      return platformCookie
        ? { security: [{ [PLATFORM_SECURITY_SCHEMES.platformRefreshCookie]: [] }] }
        : { security: [], requestBody: PLATFORM_REFRESH_BODY }
  }
}

/**
 * The security schemes of the platform plane: the bearer scheme, or the two cookie schemes in cookie delivery.
 *
 * @param options - The options this deployment resolved.
 * @returns The schemes to add to the document.
 */
export function platformSchemes(options: ResolvedOptions): Record<string, FragmentObject> {
  const schemes: Record<string, FragmentObject> = {}
  if (platformDelivery(options) === 'cookie') {
    schemes[PLATFORM_SECURITY_SCHEMES.platformAccessCookie] = {
      type: 'apiKey',
      in: 'cookie',
      name: options.platform.cookies.accessTokenName,
      description: 'Platform administrator access token, delivered as an HttpOnly cookie.'
    }
    schemes[PLATFORM_SECURITY_SCHEMES.platformRefreshCookie] = {
      type: 'apiKey',
      in: 'cookie',
      name: options.platform.cookies.refreshTokenName,
      description:
        'Platform administrator refresh token, delivered as an HttpOnly cookie scoped to the platform routes that read it.'
    }
  } else {
    schemes[PLATFORM_SECURITY_SCHEMES.platformBearer] = {
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      description:
        'Platform administrator access token, always delivered in the Authorization header regardless of tokenDelivery.'
    }
  }
  return schemes
}
