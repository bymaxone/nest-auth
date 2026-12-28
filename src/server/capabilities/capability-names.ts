/**
 * @fileoverview The closed list of capability names this package contributes to the capability
 * contract of `@bymax-one/nest-core`.
 * @layer server/capabilities
 */

/**
 * The capabilities `@bymax-one/nest-auth` reports about itself, each enabled or not. The first
 * segment, `auth`, belongs to this package. Every name is listed whatever the deployment switched
 * on, and none is built from configuration. The README says what each means and which are public:
 * an entry is public only when a browser needs it to pick a screen and its absence is not a
 * missing security control.
 *
 * @example
 * import { BYMAX_AUTH_CAPABILITIES } from '@bymax-one/nest-auth'
 * BYMAX_AUTH_CAPABILITIES.includes('auth.mfa') // true
 */
export const BYMAX_AUTH_CAPABILITIES = Object.freeze([
  'auth',
  'auth.registration',
  'auth.passwordReset',
  'auth.oauth',
  'auth.oauth.centralCallback',
  'auth.invitations',
  'auth.emailChange',
  'auth.accountDeletion',
  'auth.profile',
  'auth.workspaces',
  'auth.workspaces.invitations',
  'auth.mfa',
  'auth.sessions',
  'auth.platform',
  'auth.apiKeys',
  'auth.rateLimit',
  'auth.emailVerification'
] as const)

/** One name of {@link BYMAX_AUTH_CAPABILITIES}. */
export type BymaxAuthCapabilityName = (typeof BYMAX_AUTH_CAPABILITIES)[number]
