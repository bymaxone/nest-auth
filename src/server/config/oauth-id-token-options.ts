/**
 * @fileoverview The checks of the `oauth` options that belong to sign-in by ID token: the audience
 * lists, and the keys of the block that are not provider blocks.
 *
 * @layer Config
 */

/**
 * The keys of the `oauth` block that are not provider blocks: the redirect URLs, which
 * `validateOAuth*RedirectUrl` checks, `idTokenMaxAgeSeconds`, which the numeric checks bound, and
 * `idTokenNonce`, which the enum checks bound, and `centralCallback`, which
 * `validateOAuthCentralCallback` checks.
 */
export const OAUTH_NON_PROVIDER_KEYS: ReadonlySet<string> = new Set([
  'successRedirectUrl',
  'mfaRedirectUrl',
  'errorRedirectUrl',
  'idTokenMaxAgeSeconds',
  'idTokenNonce',
  'centralCallback'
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

/** The three redirect credentials of a provider block, in the order a refusal names them. */
const REDIRECT_CREDENTIALS = ['clientId', 'clientSecret', 'callbackUrl'] as const

/**
 * Requires each redirect credential of a Google block that has any of them to be a non-empty string.
 *
 * @param config - The Google block, already checked to be an object.
 * @throws {Error} Naming the first credential that is missing, empty or not a string; the message never holds the
 *   value.
 */
function validateGoogleRedirectCredentials(config: Record<string, unknown>): void {
  for (const field of REDIRECT_CREDENTIALS) {
    const value = config[field]
    if (typeof value === 'string' && value !== '') continue
    const path = `oauth.google.${field}`
    if (value === undefined || value === null || value === '') {
      throw new Error(
        `[BymaxAuthModule] ${path} is required when the 'google' OAuth provider is configured. ` +
          `To sign in by ID token alone, leave all three of clientId, clientSecret and callbackUrl out of the block.`
      )
    }
    // The kind only: describeReceived would print a number, and a credential's value is never put in a message.
    const kind = typeof value
    throw new Error(
      `[BymaxAuthModule] ${path} must be a string (received ${kind === 'object' ? 'an' : 'a'} ${kind}).`
    )
  }
}

/**
 * Checks the audience list of one provider block.
 *
 * Google is configured either with the three redirect credentials or with audiences alone. Audiences alone means
 * none of the three keys is in the block: a key that is there, even holding `undefined` (a variable the host read
 * from an environment where it is not set), is a credential given without a value and is refused, so a missing
 * variable held in a key of the block never turns the redirect flow off without saying so.
 *
 * Known limit: the options are read through `readOwnOrClass`, which also reads what a host class or a Proxy
 * answers, and an `undefined` that is not an own key of the block (a class getter, an inherited property, a Proxy)
 * is read as an absent key. Three such values beside `idTokenAudiences` therefore boot with the redirect flow off.
 *
 * @param provider - The provider's key in the `oauth` block.
 * @param config - The provider block, already checked to be an object.
 * @returns `true` when the provider holds nothing else to check: Apple, and Google with audiences alone.
 * @throws {Error} Naming the option, for a list that is empty, holds an empty entry, or is missing
 *   for Apple, for a Google block with neither the credentials nor audiences, and for a Google credential that is
 *   present without a string value.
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
    provider === 'google' && REDIRECT_CREDENTIALS.every((field) => !Object.hasOwn(config, field))
  if (audiencesOnly && config['idTokenAudiences'] === undefined) {
    throw new Error(
      `[BymaxAuthModule] oauth.google needs either the redirect credentials (clientId, clientSecret and ` +
        `callbackUrl) or oauth.google.idTokenAudiences.`
    )
  }
  if (provider === 'google' && !audiencesOnly) validateGoogleRedirectCredentials(config)
  validateIdTokenAudiences(`oauth.${provider}.idTokenAudiences`, config['idTokenAudiences'], false)
  return audiencesOnly
}
