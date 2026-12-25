/**
 * @fileoverview The checks of the `oauth` options that belong to sign-in by ID token: the audience
 * lists, and the keys of the block that are not provider blocks.
 *
 * @layer Config
 */

/**
 * The keys of the `oauth` block that are not provider blocks: the redirect URLs, which
 * `validateOAuth*RedirectUrl` checks, `idTokenMaxAgeSeconds`, which the numeric checks bound, and
 * `idTokenNonce`, which the enum checks bound.
 */
export const OAUTH_NON_PROVIDER_KEYS: ReadonlySet<string> = new Set([
  'successRedirectUrl',
  'mfaRedirectUrl',
  'errorRedirectUrl',
  'idTokenMaxAgeSeconds',
  'idTokenNonce'
])

/**
 * Requires an ID-token audience list to hold at least one non-empty client ID. An empty list would make the native
 * route answer every token with a refusal, and an empty entry is a missing environment variable, never a client ID.
 *
 * @param path - The option's dotted path.
 * @param value - The configured list, already checked to be a list of strings when present.
 * @param required - Whether the list must be present.
 * @throws {Error} Naming the option.
 */
function validateIdTokenAudiences(path: string, value: unknown, required: boolean): void {
  if (value === undefined && !required) return
  const list = value as readonly string[] | undefined
  if (list === undefined || list.length === 0 || list.some((entry) => entry.trim() === '')) {
    throw new Error(
      `[BymaxAuthModule] ${path} must list at least one client ID, and no empty one, ` +
        `when ID-token sign-in is configured.`
    )
  }
}

/**
 * Checks the audience list of one provider block.
 *
 * Google is configured either with the three redirect credentials or with audiences alone. A credential the host
 * left out (absent or `undefined`) is not given; an empty string is given and empty, so an unset environment
 * variable never turns the redirect flow off without saying so.
 *
 * @param provider - The provider's key in the `oauth` block.
 * @param config - The provider block, already checked to be an object.
 * @returns `true` when the provider holds nothing else to check: Apple, and Google with audiences alone.
 * @throws {Error} Naming the option, for a list that is empty, holds an empty entry, or is missing
 *   for Apple, or for a Google block with neither the credentials nor audiences.
 */
export function validateIdTokenAudiencesOf(
  provider: string,
  config: Record<string, unknown>
): boolean {
  // Apple signs in by ID token only: its one field is the audience list, and it has no secret or callback.
  if (provider === 'apple') {
    validateIdTokenAudiences('oauth.apple.audiences', config['audiences'], true)
    return true
  }
  const audiencesOnly =
    provider === 'google' &&
    config['clientId'] === undefined &&
    config['clientSecret'] === undefined &&
    config['callbackUrl'] === undefined
  if (audiencesOnly && config['idTokenAudiences'] === undefined) {
    throw new Error(
      `[BymaxAuthModule] oauth.google needs either the redirect credentials (clientId, clientSecret and ` +
        `callbackUrl) or oauth.google.idTokenAudiences.`
    )
  }
  validateIdTokenAudiences(`oauth.${provider}.idTokenAudiences`, config['idTokenAudiences'], false)
  return audiencesOnly
}
