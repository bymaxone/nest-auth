/**
 * @fileoverview The one definition of "Google has redirect credentials", read by the plugin builder and by the
 * discovery document so the two cannot disagree about whether the redirect flow exists.
 *
 * @layer Config
 */

/** The redirect credentials of `oauth.google`, each as the host left it. */
export interface GoogleRedirectCredentials {
  clientId?: string | undefined
  clientSecret?: string | undefined
  callbackUrl?: string | undefined
}

/** A credential the host gave a value, an empty string being a value that is empty. */
function isFilled(value: string | undefined): value is string {
  return typeof value === 'string' && value !== ''
}

/**
 * Whether Google is configured for the browser redirect flow: all three credentials are present and not empty.
 *
 * @param google - The `oauth.google` block, or `undefined` when it is not configured.
 * @returns `true` only when `clientId`, `clientSecret` and `callbackUrl` are all non-empty strings.
 */
export function hasGoogleRedirectCredentials(
  google: GoogleRedirectCredentials | undefined
): google is Required<GoogleRedirectCredentials> {
  return (
    google !== undefined &&
    isFilled(google.clientId) &&
    isFilled(google.clientSecret) &&
    isFilled(google.callbackUrl)
  )
}
