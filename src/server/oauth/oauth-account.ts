/**
 * @fileoverview The three things a verified OAuth profile does to the user store: find the account
 * a token's address may link to, create an account, and link an identity to one; and the form of
 * the address they all look it up by.
 *
 * Each takes what it reads and logs through, so `oauth-sign-in.ts` keeps the order of the flow and
 * these keep the rules of the store.
 *
 * @layer OAuth
 */

import type { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { OAuthProfile } from '../interfaces/oauth-provider.interface'
import type { AuthUser, IUserRepository } from '../interfaces/user-repository.interface'
import { logEvent } from '../observability/log-event'
import { assertNotBlocked } from '../utils/assert-not-blocked'
import { normalizeEmail } from '../utils/normalize-email'
import { checked, pinned } from '../utils/settle'

/**
 * Gives a provider's profile the address form every other path of the library stores and looks
 * up: trimmed and lowercased. A repository that compares addresses exactly would otherwise not
 * find the account a sign-up wrote in lowercase, create a second one, and keep a stored address
 * that a password reset never finds. An empty address stays empty.
 *
 * @param profile - What the plugin or the ID-token verifier returned.
 * @returns A copy of the profile with its address normalized.
 */
export function withNormalizedEmail(profile: OAuthProfile): OAuthProfile {
  return { ...profile, email: normalizeEmail(profile.email) }
}

/** What the account steps read and log through. */
export interface OAuthAccountDeps {
  /** The host's user store. */
  readonly userRepo: IUserRepository
  /** The service's logger, so a line keeps the service's name. */
  readonly logger: Logger
}

/**
 * Finds the account a token's address may link to, when the token has no link yet.
 *
 * @param deps - What the step reads and logs through.
 * @param profile - The verified profile.
 * @param tenantId - The tenant the sign-in resolved to.
 * @returns The account owning a verified address, or `null` for an unverified one: an address
 *   the provider did not verify proves nothing about the mailbox, so it never links.
 * @throws `AuthException(OAUTH_FAILED)` for a token without an address, or an account that never
 *   verified the address.
 */
export async function findLinkCandidate(
  deps: OAuthAccountDeps,
  profile: OAuthProfile,
  tenantId: string
): Promise<AuthUser | null> {
  if (profile.email.length === 0) throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
  if (!profile.emailVerified) return checked(null)
  const user = checked(await pinned(deps.userRepo.findByEmail({ email: profile.email, tenantId })))
  // Anyone may register an address and never verify it: such an account is refused here, before
  // the hook, so it is neither linked nor collides as a create (a different answer).
  if (user && user.emailVerified !== true) {
    logEvent(deps.logger, 'AUTH_OAUTH_LINK_REFUSED')
    throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
  }
  return checked(user)
}

/**
 * Provisions a new account from a verified OAuth profile.
 *
 * @param deps - What the step reads and logs through.
 * @param provider - The provider name.
 * @param tenantId - The tenant the flow resolved to.
 * @param profile - The provider's profile.
 * @param beforeCreate - Told what is about to be created; throwing creates nothing.
 * @returns The created account.
 * @throws `AuthException(OAUTH_EMAIL_MISMATCH)` when the address already belongs to an account.
 */
export async function createAccount(
  deps: OAuthAccountDeps,
  provider: string,
  tenantId: string,
  profile: OAuthProfile,
  beforeCreate: (account: { email: string; name: string }) => Promise<unknown>
): Promise<AuthUser> {
  const derivedName = profile.name ?? profile.email.replace(/@.*/s, '')

  // An account may already own this address without being linked to this OAuth identity
  // — a local registration, or a link to a different provider. `findByOAuthId` above does
  // not see it, so creating would violate the repository's uniqueness constraint and
  // surface as an opaque 500. It is a conflict, and the caller can act on it (sign in and
  // link instead), so it is reported as one. rust-auth answers the same 409
  // `auth.oauth_email_mismatch` for the same collision.
  //
  // A concurrent create between this check and the insert still reaches the repository.
  // Nothing portable can be done about that here — `IUserRepository` is host-implemented
  // and its errors are untyped — so the check closes the deterministic case and leaves
  // the race to the constraint.
  if (await pinned(deps.userRepo.findByEmail({ email: profile.email, tenantId }))) {
    logEvent(deps.logger, 'AUTH_OAUTH_CREATE_REFUSED')
    throw new AuthException(AUTH_ERROR_CODES.OAUTH_EMAIL_MISMATCH)
  }

  await pinned(beforeCreate({ email: profile.email, name: derivedName }))
  const created = await pinned(
    deps.userRepo.createWithOAuth({
      email: profile.email,
      name: derivedName,
      tenantId,
      // What the provider actually asserted, not a convenient constant. An account created
      // from an unverified address belongs to whoever controls the OAuth account, not to
      // whoever controls the mailbox; marking it verified would make the consumer's
      // "this email is proven" invariant false from the first login.
      emailVerified: profile.emailVerified,
      oauthProvider: provider,
      oauthProviderId: profile.providerId
    })
  )
  logEvent(deps.logger, 'AUTH_USER_REGISTERED', {
    userId: created.id,
    tenantId: created.tenantId,
    via: 'oauth'
  })
  return checked(created)
}

/**
 * Links the OAuth identity to the account the flow already found.
 *
 * @param deps - What the step reads and logs through.
 * @param provider - The provider name.
 * @param profile - The provider's profile.
 * @param existingAuthUser - The account to link, or `null` when there is none.
 * @param blockedStatuses - The statuses that may not sign in.
 * @returns The account re-read after linking.
 * @throws `AuthException` with the code of its status when the account is blocked, before anything is
 *   written; `AuthException(OAUTH_FAILED)` when there is no account to link, it holds another link,
 *   or it cannot be re-read.
 */
export async function linkAccount(
  deps: OAuthAccountDeps,
  provider: string,
  profile: OAuthProfile,
  existingAuthUser: AuthUser | null,
  blockedStatuses: readonly string[]
): Promise<AuthUser> {
  if (!existingAuthUser) {
    // Hook returned 'link' but there is no existing user — treat as OAuth failure.
    throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
  }
  // The status gate that follows the account resolution runs once the link is written, and a link
  // is a standing hold on the account: a blocked one is refused here, before `linkOAuth` writes it.
  assertNotBlocked(existingAuthUser.status, blockedStatuses)
  // An account has one provider slot and a link overwrites it: one holding another identity is
  // refused, so it is never moved to a new subject. An empty slot (absent, null or '') holds none.
  const { oauthProvider: held, oauthProviderId: heldId } = existingAuthUser
  if ((held || heldId) && (held !== provider || heldId !== profile.providerId)) {
    logEvent(deps.logger, 'AUTH_OAUTH_LINK_REFUSED')
    throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
  }
  await pinned(
    deps.userRepo.linkOAuth({
      id: existingAuthUser.id,
      tenantId: existingAuthUser.tenantId,
      provider,
      providerId: profile.providerId
    })
  )
  // Re-fetch by primary key (more direct than findByOAuthId — id is already known).
  const linked = await pinned(
    deps.userRepo.findById({
      id: existingAuthUser.id,
      tenantId: existingAuthUser.tenantId
    })
  )
  if (!linked) {
    throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
  }
  return checked(linked)
}

/**
 * Refuses an account that may not sign in: a blocked status, or an unverified address where the
 * deployment requires one.
 *
 * Every credential flow of the library runs the status gate, so a BANNED or SUSPENDED account
 * holding a linked provider identity cannot sign back in; it runs before the MFA branch so a
 * blocked account cannot even obtain a temp token. The verification gate is on the same footing as
 * password login: an OAuth identity does not substitute for a verified address, and the `create`
 * branch records what the provider asserted rather than promoting it by signing in.
 *
 * @param authUser - The account the flow resolved to.
 * @param options - The deployment's blocked statuses and verification requirement.
 * @throws `AuthException` for a blocked status or an unverified address.
 */
export function assertMaySignIn(
  authUser: AuthUser,
  options: {
    readonly blockedStatuses: readonly string[]
    readonly emailVerification: { readonly required: boolean }
  }
): void {
  assertNotBlocked(authUser.status, options.blockedStatuses)
  if (options.emailVerification.required && !authUser.emailVerified) {
    throw new AuthException(AUTH_ERROR_CODES.EMAIL_NOT_VERIFIED)
  }
}
